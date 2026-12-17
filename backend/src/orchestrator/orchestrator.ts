import type { SupabaseClient } from '@supabase/supabase-js';
import type { BotState } from '@app/shared';
import { logger } from '../lib/logger';
import { decide } from '../negotiation';
import type { NegotiationDefaults, ProductPricing } from '../negotiation/types';
import { getLlmClient, isTemplateOnly, LlmUnavailableError, type Classification, type ComposeContext, type DeliveryDetails, type ReplySpec } from '../llm';
import { sendButtons, sendDocument, sendImage, sendText } from '../whatsapp/client';
import { chargeLlmCall, DEFAULT_LLM_DAILY_CAP, FREE_QUOTA, outboundThisMonth, withLlmBudget } from '../lib/usage';
import { billingMode } from '../lib/billing';
import { codOn } from '../lib/validation';
import { productImageUrl } from '../lib/images';
import { loadConfig } from '../config';
import { downloadWhatsAppMedia, uploadScreenshot } from '../whatsapp/media';
import { signedSlipUrl } from './slip';
import type { NormalizedMessage } from '../whatsapp/types';
import { resolveProduct, type CatalogItem } from './resolve';
import { pickUpsell, type UpsellCandidate } from './upsell';
import { priceGuardOk, sanctionedNumbers } from './guard';
import { samePhone } from '../lib/phone';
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
}

const rupees = (paisa: number): number => Math.round(paisa / 100);
/** Above this, an order for an item whose stock isn't tracked goes to the merchant as a bulk request. */
const MAX_UNTRACKED_QTY = 100;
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

function fallbackText(spec: ReplySpec): string {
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
    case 'order_ack': return `Bohat khoob! ${spec.productName} Rs ${spec.priceRupees}. Ab order details leta hoon.`;
    case 'ask_delivery': return 'Bohat khoob! Order ke liye apna poora naam, address aur area/shehar bhej dein.';
    case 'ask_delivery_missing': return `Aapka ${spec.missing} bhi bata dein taake delivery ho sake.`;
    case 'ask_payment_method': return spec.methods.length === 1 && spec.methods[0] === 'cod'
      ? `Aapke order ka total Rs ${spec.priceRupees} hai. Payment Cash on Delivery hogi — confirm karne ke liye "haan" likh dein.`
      : `Aapke order ka total Rs ${spec.priceRupees} hai. Payment Cash on Delivery karenge ya bank transfer?`;
    case 'bank_await': return 'Amount transfer kar ke payment ka screenshot yahan bhej dein, shukriya.';
    case 'payment_received': return 'Screenshot mil gaya, verify kar ke abhi confirm karte hain.';
    case 'payment_verified': return `Order ${spec.orderNumber} confirm ho gaya. Shukriya!`;
    case 'order_status': {
      if (!spec.orderNumber) return 'Aapka koi order abhi record mein nahi mila. Order karna ho to product ka naam batayein.';
      const line = `Aapka order ${spec.orderNumber} ${STATUS_UR[spec.status ?? ''] ?? spec.status} hai.`;
      return spec.claimPaid && spec.status === 'awaiting_payment' ? `${line} Payment ka screenshot yahan bhej dein, verify kar ke confirm karte hain.` : line;
    }
    case 'clarify': return 'Zara batayein kaunsa product chahiye?';
    case 'chitchat': return 'Ji bilkul! Batayein kaise madad karoon?';
    case 'handoff': return 'Aapko humari team se connect kar raha hoon, thodi dair mein reply aayega.';
    case 'upsell': return `Sath mein ${spec.productName} bhi le lein? Sirf Rs ${spec.priceRupees} — order ke sath hi bhej denge.`;
    case 'product_answer': return `Ye main malik se confirm kar ke batata hoon, thodi dair mein jawab deta hoon.`;
    case 'kb_answer': return `Ye main malik se confirm kar ke batata hoon, thodi dair mein jawab deta hoon.`;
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
const ORDER_FLOW_STATES: BotState[] = ['collecting_delivery', 'selecting_payment', 'awaiting_payment_proof'];

export async function runOrchestrator(db: SupabaseClient, ctx: OrchestratorCtx, message: NormalizedMessage): Promise<void> {
  // M5: every AI call in this turn is counted against the shop's daily cap; the cap itself is
  // read with the merchant below and set on the same budget object.
  const budget = { db, phoneNumberId: ctx.phoneNumberId, cap: DEFAULT_LLM_DAILY_CAP };
  return withLlmBudget(budget, () => runTurn(db, ctx, message, budget));
}

async function runTurn(db: SupabaseClient, ctx: OrchestratorCtx, message: NormalizedMessage, budget: { cap: number }): Promise<void> {
  // P5 (IC-8): opted-out and blocked customers are store-only, before any LLM call. The message
  // is already saved; bumping unread_count is what makes it show in the inbox. The exact words
  // "start" / "shuru" re-opt a customer in and get one welcome.
  const cust = await db.from('customers').select('wa_opt_in_status, is_blocked').eq('id', ctx.customerId).maybeSingle();
  const silent = cust.data?.is_blocked ? 'blocked' : cust.data?.wa_opt_in_status === 'out' ? 'opted out' : null;
  if (silent) {
    if (silent === 'opted out' && START_RE.test(message.text ?? '')) {
      await db.from('customers').update({ wa_opt_in_status: 'in', wa_opt_in_source: 'keyword', wa_opt_in_at: new Date().toISOString() }).eq('id', ctx.customerId);
      await reply(db, ctx, 'Khush aamdeed! Aap dobara hamare messages receive karenge. Kaise madad kar sakte hain?', 'greeting', {});
      return;
    }
    const c = await db.from('conversations').select('unread_count').eq('id', ctx.conversationId).maybeSingle();
    await db.from('conversations').update({ unread_count: ((c.data?.unread_count as number | undefined) ?? 0) + 1 }).eq('id', ctx.conversationId);
    logger.info({ customerId: ctx.customerId, why: silent }, 'customer silent, not replying');
    return;
  }

  const merchantRes = await db
    .from('merchants')
    .select('id, business_name, bot_persona, negotiation_defaults, settings, business_hours, phone, status')
    .eq('id', ctx.merchantId)
    .single();
  const merchant = merchantRes.data;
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
  if (settings.botEnabled === false && !samePhone(message.from, merchant.phone as string | null)) {
    logger.info({ merchantId: ctx.merchantId }, 'bot disabled — not replying');
    return;
  }
  if (typeof settings.llmDailyCap === 'number' && settings.llmDailyCap > 0) budget.cap = settings.llmDailyCap;

  const persona = (merchant.bot_persona ?? {}) as { name?: string; style?: string; greeting?: string };
  const cc: ComposeContext = {
    businessName: merchant.business_name ?? 'Shop',
    botName: persona.name,
    style: persona.style === 'narm' || persona.style === 'sakht' ? persona.style : 'standard',
    language: 'roman_urdu',
  };
  const defaults = coerceDefaults(merchant.negotiation_defaults);

  const convoRes = await db.from('conversations').select('current_state, context, status, unread_count').eq('id', ctx.conversationId).single();
  // Human takeover: bot stays silent; message is already stored. Merchant replies from the inbox.
  if (convoRes.data?.status === 'human_takeover') {
    await db.from('conversations').update({ unread_count: ((convoRes.data as { unread_count?: number }).unread_count ?? 0) + 1 }).eq('id', ctx.conversationId);
    logger.info({ conversationId: ctx.conversationId }, 'human takeover — bot silent');
    return;
  }
  // After a finished order, the next inbound message starts a NEW shopping session:
  // drop stale product/negotiation/delivery context so we don't re-quote the old item.
  const context: Record<string, unknown> =
    convoRes.data?.current_state === 'completed' ? {} : ((convoRes.data?.context ?? {}) as Record<string, unknown>) || {};

  const catRes = await db
    .from('products')
    .select('id, name, price, cost, currency, negotiable, max_discount_pct, min_price, stock, track_stock, description, attributes, images')
    .eq('merchant_id', ctx.merchantId)
    .eq('is_active', true)
    .gt('price', 0) // an unpriced product must never be quoted as "Rs 0"
    .order('created_at');
  const catalog: CatalogItem[] = (catRes.data ?? []).map((r) => ({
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

  // Reactions (👍 on a message) are not conversation — store-only, never reply. The same for a
  // buyer editing or deleting a message (numbers on the WhatsApp Business app get those): the bot
  // already answered the original, and answering again would be a second, confusing reply.
  if (message.type === 'reaction' || message.rawType === 'edit' || message.rawType === 'revoke') return;
  // A voice note we couldn't transcribe: ask to type instead of replying nonsense.
  if (message.type === 'audio' && !text) {
    await reply(db, ctx, 'Maazrat, voice note wazeh nahi thi. Baraye meharbani likh kar bhej dein 🙏', state, context, false);
    return;
  }

  // P5 (FR-P5.2): the exact STOP words work in every state, before any LLM call.
  if (message.type !== 'image' && STOP_RE.test(text)) return optOut(db, ctx, context);
  // P8.5: the chat so far goes to every AI call as context (the current message is excluded).
  cc.history = await recentHistory(db, ctx.conversationId, message.waMessageId);

  // M5: past the free 1,000 messages a month, a shop set to "hand off" stops selling to NEW
  // conversations; a buyer already in checkout finishes (the states below), never dropped.
  if (settings.afterFreeQuota === 'handoff' && !ORDER_FLOW_STATES.includes(state) && (await outboundThisMonth(db, ctx.phoneNumberId)) >= FREE_QUOTA) {
    await handoff(db, ctx, cc, context, state, `This shop's free ${FREE_QUOTA} WhatsApp messages for the month are used up and Settings → Messages is set to "hand off", so the bot handed this chat to you.`);
    return;
  }

  // P7 (FR-P7.6): an unpaid plan or a used-up conversation allowance puts the shop in hand-over
  // mode the same way: new chats go to the merchant, a buyer already in checkout finishes.
  if (!ORDER_FLOW_STATES.includes(state)) {
    const billing = await billingMode(db, merchant);
    if (billing.mode === 'handoff') {
      await handoff(db, ctx, cc, context, state, billing.reason === 'limit'
        ? "This shop's conversation allowance for the month is used up, so the bot handed this chat to you. Billing has the details."
        : 'This shop has an unpaid invoice, so the bot hands new chats to you until it is paid. Billing has the details.');
      return;
    }
  }

  // ── Phase-4 order-flow states are handled WITHOUT a classify call (fewer LLM calls) ──
  if (state === 'collecting_delivery') return handleDelivery(db, ctx, cc, context, merchant.settings, message);
  if (state === 'selecting_payment') return handlePayment(db, ctx, cc, context, message);
  if (state === 'awaiting_payment_proof') return handlePaymentProof(db, ctx, cc, context, message);

  // P8.3: "status" / "mera order kahan hai" as the whole message never needs the classifier.
  if (STATUS_RE.test(text)) return orderStatusReply(db, ctx, context, state);

  // ── Shopping states: classify intent ──
  let cls: Classification;
  if (state === 'negotiating' && isPlainYes(text)) {
    // A plain yes ("g", "ji", "theek hai") to the price the bot just named is an accept, decided
    // here and not by the model: Claude read "G" and "ji" as a greeting (2026-12-17), so the bot
    // said salaam again and dropped the deal. Only while haggling, where the bot's last line always
    // names a price; anywhere else a bare "ok" may answer something else, and the classifier reads
    // it with the chat in front of it.
    cls = { intent: 'accept', productQuery: null, quantity: null, offerPaisa: null, offerScope: null, language: 'roman_urdu' };
  } else {
    try {
      await chargeLlmCall(); // M5 daily AI cap → the same handoff as an outage
      cls = await getLlmClient().classify(text, { productNames: catalog.map((c) => c.name), history: cc.history });
    } catch {
      // The AI is down (quota/outage). Hand the chat to a person rather than promise a reply that never comes.
      await handoff(db, ctx, cc, context, state, 'The AI is unavailable (quota or outage), so the bot handed this chat to you.');
      return;
    }
  }

  // Resolve product. Only carry the active item forward when the customer did NOT name a
  // new one — an explicit mention that doesn't match the catalog is "not found", never a
  // silent fallback to the previous product.
  const activeId = context.activeProductId as string | undefined;
  const mentioned = !!(cls.productQuery && cls.productQuery.trim());
  const hit = resolveProduct(cls.productQuery, catalog);
  // Several matches ("shirt" → T-Shirt, Dress Shirt): stay on the active product if it is one
  // of them, otherwise ask which one. Never pick arbitrarily.
  const candidates = Array.isArray(hit) ? hit : null;
  const single = Array.isArray(hit) ? null : hit;
  const product = candidates
    ? candidates.find((c) => c.id === activeId) ?? null
    : single ?? (mentioned ? null : catalog.find((c) => c.id === activeId) ?? null);

  // ── Intent routing ──
  if (cls.intent === 'stop') return optOut(db, ctx, context);
  // P8.3: "mera order kahan hai?" / "payment kar di" answer from the buyer's latest placed order, never from the price path.
  if (cls.intent === 'ask_status' || cls.intent === 'claim_paid') return orderStatusReply(db, ctx, context, state, cls.intent === 'claim_paid');
  if (cls.intent === 'out_of_scope' && !product) {
    await reply(db, ctx, await safeCompose({ kind: 'clarify' }, cc), state, context, false);
    return;
  }
  if (cls.intent === 'human_request' || cls.intent === 'complaint') {
    await handoff(db, ctx, cc, context, convoRes.data?.current_state as BotState);
    return;
  }

  // Immediately after an upsell suggestion, "nahi" declines gracefully — the bot must
  // never start haggling over an add-on the customer didn't ask for.
  if (context.upsell === true && cls.intent === 'reject' && cls.offerPaisa == null) {
    await reply(db, ctx, 'Koi baat nahi! Aapka order jald pahunch jaye ga. Shukriya 😊', 'completed', {});
    return;
  }
  // ...and "haan, le lo" accepts it at the quoted price (skip the re-quote round-trip).
  if (context.upsell === true && cls.intent === 'add_to_order' && cls.offerPaisa == null) {
    cls = { ...cls, intent: 'accept' };
  }

  // A greeting or small talk is always just that — never quote a leftover active product.
  if (cls.intent === 'greet' || cls.intent === 'chitchat') {
    // The merchant's own greeting (P2 step 6) and today's hours (FR-P2.5) — both merchant text, so the guard allows their numbers.
    const greeting: ReplySpec = {
      kind: 'greeting',
      ...(persona.greeting?.trim() ? { greetingText: persona.greeting.trim() } : {}),
      ...(todayHoursText(merchant.business_hours) ? { hoursText: todayHoursText(merchant.business_hours)! } : {}),
    };
    const spec: ReplySpec = cls.intent === 'greet' ? greeting : { kind: 'chitchat' };
    await reply(db, ctx, await safeCompose(spec, cc), 'browsing', context);
    return;
  }

  // Shop-level questions (delivery, returns, address, hours) — answered ONLY from the
  // merchant's knowledgebase; never invented. State/context untouched, chat continues.
  if (cls.intent === 'ask_shop_info') {
    const kb = kbText(merchant.settings);
    if (!kb) {
      await reply(db, ctx, 'Ye main malik se confirm kar ke batata hoon 🙏 Tab tak aur kuch poochna ho to zaroor batayein.', state, context, false);
      return;
    }
    await reply(db, ctx, await safeCompose({ kind: 'kb_answer', question: text, kb }, cc), state, context, false);
    return;
  }

  if (!product) {
    if (candidates) {
      const spec: ReplySpec = { kind: 'choose_product', options: candidates.slice(0, 5).map((c) => c.name) };
      await reply(db, ctx, await safeCompose(spec, cc), 'browsing', context);
      return;
    }
    // wants a product/price but we couldn't resolve it
    if (['ask_product', 'ask_price', 'make_offer', 'add_to_order'].includes(cls.intent)) {
      const q = (cls.productQuery ?? text).trim();
      // Named something specific we don't carry → say it's unavailable; otherwise ask which.
      const spec: ReplySpec = mentioned || !catalog.length ? { kind: 'not_found', query: q } : { kind: 'clarify' };
      await reply(db, ctx, await safeCompose(spec, cc), 'browsing', context);
      return;
    }
    await reply(db, ctx, await safeCompose({ kind: 'clarify' }, cc), 'browsing', context);
    return;
  }

  // stock check
  if (product.trackStock && product.stock != null && product.stock <= 0) {
    await reply(db, ctx, await safeCompose({ kind: 'out_of_stock', productName: product.name }, cc), 'browsing', context);
    return;
  }

  // "photo dikhao" → send the product photo; the caption is a price-guarded quote.
  if (cls.intent === 'ask_photo') {
    const img = productImageUrl(loadConfig().SUPABASE_URL, product.images?.[0]);
    const caption = await safeCompose({ kind: 'quote', productName: product.name, priceRupees: rupees(product.price) }, cc);
    const pctx = { ...context, upsell: undefined, activeProductId: product.id };
    if (img) await replyImage(db, ctx, img, caption, 'product_qa', pctx);
    else await reply(db, ctx, `Maazrat, ${product.name} ki photo abhi available nahi. ${caption}`, 'product_qa', pctx);
    return;
  }

  // Product-detail questions ("cotton hai?", "size?") — answered ONLY from merchant facts.
  if (cls.intent === 'ask_product_info') {
    const facts = productFacts(product);
    const pctx = { ...context, upsell: undefined, activeProductId: product.id };
    if (!facts) {
      await reply(db, ctx, 'Ye main malik se confirm kar ke batata hoon 🙏 Tab tak rate ya order ke liye batayein.', 'product_qa', pctx);
      return;
    }
    await reply(db, ctx, await safeCompose({ kind: 'product_answer', productName: product.name, question: text, facts }, cc), 'product_qa', pctx);
    return;
  }

  // Quantity: an explicit mention wins; otherwise KEEP the negotiation's persisted quantity
  // ("2 shirts" then "1900 final" must stay an order for 2, not silently reset to 1).
  const qtyMentioned = cls.quantity != null && cls.quantity > 0 ? Math.round(cls.quantity) : null;
  const neg = await getOrCreateNegotiation(db, ctx, product, qtyMentioned ?? 1);
  const quantity = qtyMentioned ?? ((neg?.quantity as number | null) ?? 1);
  // upsell flag lives exactly one turn (the reply to the suggestion), then clears.
  const newContext = { ...context, upsell: undefined, activeProductId: product.id, activeNegotiationId: neg?.id };

  // Never quote or agree to more than can be delivered.
  if (product.trackStock && product.stock != null && quantity > product.stock) {
    await reply(db, ctx, await safeCompose({ kind: 'limited_stock', productName: product.name, available: product.stock }, cc), 'product_qa', newContext);
    return;
  }
  if (!product.trackStock && quantity > MAX_UNTRACKED_QTY) {
    await handoff(db, ctx, cc, newContext, state, `Bulk request: ${quantity} × ${product.name}.`);
    return;
  }

  // Engine prices are per-unit; for "3 kitnay ki?" the reply also states the line total.
  const withQty = (unitPaisa: number) =>
    quantity > 1 ? { quantity, totalRupees: rupees(unitPaisa * quantity) } : {};

  // Interest without an offer, first touch → QUOTE the list price (don't start haggling).
  if (['ask_price', 'ask_product', 'add_to_order'].includes(cls.intent) && cls.offerPaisa == null && (neg?.rounds ?? 0) === 0) {
    // "3 kitnay ki hain?" — persist the newly-stated quantity so a later "theek hai" orders 3, not 1.
    if (qtyMentioned && neg && neg.quantity !== qtyMentioned) await saveNeg(db, neg.id, { quantity: qtyMentioned });
    const quoteText = await safeCompose({ kind: 'quote', productName: product.name, priceRupees: rupees(product.price), ...withQty(product.price) }, cc);
    // First mention of a product with a photo → send the photo with the quote as caption.
    const firstTouch = context.activeProductId !== product.id;
    const img = firstTouch ? productImageUrl(loadConfig().SUPABASE_URL, product.images?.[0]) : null;
    if (img) await replyImage(db, ctx, img, quoteText, 'product_qa', newContext);
    else await reply(db, ctx, quoteText, 'product_qa', newContext);
    return;
  }

  // Determine the customer's offer for the engine.
  let customerOffer: number | null = cls.offerPaisa;
  // "2 shirts 3000 me" is a TOTAL for the lot — convert to per-unit before comparing
  // against the per-unit list/floor, or a below-floor bulk offer looks like a premium.
  if (customerOffer != null && cls.offerScope === 'total' && quantity > 1) {
    customerOffer = Math.round(customerOffer / quantity / 100) * 100;
  }
  const mapIntent: 'offer' | 'wants_discount' | 'accepts' | 'other' =
    cls.intent === 'make_offer' ? 'offer' : cls.intent === 'accept' ? 'accepts' : cls.intent === 'reject' ? 'wants_discount' : 'other';
  if (cls.intent === 'accept' && customerOffer == null) customerOffer = neg?.last_bot_offer ?? product.price;
  if (cls.intent === 'ask_price' && customerOffer == null) customerOffer = null; // restate via HOLD path below

  const decision = decide({
    product: toPricing(product),
    defaults,
    quantity,
    history: {
      rounds: neg?.rounds ?? 0,
      lastBotOffer: neg?.last_bot_offer ?? null,
      lastCustomerOffer: neg?.last_customer_offer ?? null,
      finalOffered: neg?.final_offered ?? false,
      status: 'ongoing',
    },
    customerOffer,
    intent: mapIntent,
  });

  // Persist the round + map to a reply.
  let spec: ReplySpec;
  const nextState: BotState = 'negotiating';
  const negPatch: Record<string, unknown> = {
    floor_price: decision.audit.floor,
    last_customer_offer: customerOffer ?? neg?.last_customer_offer ?? null,
    quantity,
  };

  // ACCEPT → lock the deal and start the order flow. CD-15/16.
  if (decision.action === 'ACCEPT') {
    await saveNeg(db, neg?.id, { ...negPatch, status: 'agreed', agreed_price: decision.price, last_bot_offer: decision.price });

    // Returning buyer in the same chat (e.g. accepted an upsell): we already have full
    // delivery details — skip straight to the payment question instead of re-asking.
    const prev = (context.delivery ?? {}) as Partial<DeliveryInfo>;
    if (prev.name && prev.address && prev.area) {
      const delivery: DeliveryInfo = {
        name: prev.name,
        address: prev.address,
        area: prev.area,
        city: prev.city ?? null,
        phone: prev.phone ?? ctx.customerWaId ?? null,
      };
      const charge = await getDeliveryCharge(db, ctx.merchantId, delivery.area, merchant.settings);
      const order = charge === null ? null : await createDraftOrder(db, ctx, delivery, charge); // unserved → ask again below
      if (order) {
        const dctx = { ...newContext, delivery, pendingOrderId: order.orderId };
        await reply(db, ctx, await safeCompose({ kind: 'accept', productName: product.name, priceRupees: rupees(decision.price!), ...withQty(decision.price!) }, cc), 'selecting_payment', dctx, false);
        await askPaymentMethod(db, ctx, cc, order.total, dctx);
        return;
      }
    }

    const dctx = { ...newContext, delivery: {} };
    await reply(db, ctx, await safeCompose({ kind: 'accept', productName: product.name, priceRupees: rupees(decision.price!), ...withQty(decision.price!) }, cc), 'collecting_delivery', dctx, false);
    await reply(db, ctx, await safeCompose({ kind: 'ask_delivery' }, cc), 'collecting_delivery', dctx);
    return;
  }

  switch (decision.action) {
    case 'COUNTER':
      spec = { kind: 'counter', productName: product.name, priceRupees: rupees(decision.price!), final: decision.final, ...withQty(decision.price!) };
      Object.assign(negPatch, { rounds: decision.audit.round, last_bot_offer: decision.price, final_offered: (neg?.final_offered ?? false) || !!decision.final });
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
      if (defaults.stalemateAction === 'hold_and_close') {
        const last = decision.audit.floor;
        spec = { kind: 'hold', productName: product.name, priceRupees: rupees(last), ...withQty(last) };
        Object.assign(negPatch, { last_bot_offer: last });
        break;
      }
      await saveNeg(db, neg?.id, { ...negPatch, status: 'rejected' });
      await handoff(db, ctx, cc, newContext, 'negotiating', `Haggling stalled on ${product.name}: the customer won't meet the lowest price.`);
      return;
    case 'ASK':
      spec = { kind: 'clarify' };
      break;
    default:
      spec = { kind: 'clarify' };
  }

  await saveNeg(db, neg?.id, negPatch);
  await reply(db, ctx, await safeCompose(spec, cc), nextState, newContext);
}

async function saveNeg(db: SupabaseClient, id: string | undefined, patch: Record<string, unknown>): Promise<void> {
  if (!id) return;
  await db.from('negotiations').update(patch).eq('id', id);
}

async function handoff(
  db: SupabaseClient,
  ctx: OrchestratorCtx,
  cc: ComposeContext,
  context: Record<string, unknown>,
  resumeFrom: BotState | undefined,
  note = 'A conversation was handed off to a human.'
): Promise<void> {
  await db
    .from('conversations')
    .update({ status: 'human_takeover', current_state: 'handoff', context: { ...context, resume_state: resumeFrom ?? 'greeting' } })
    .eq('id', ctx.conversationId);
  await notify(db, ctx.merchantId, { type: 'takeover_request', title: 'Bot needs help', body: note, data: { conversationId: ctx.conversationId } });
  await reply(db, ctx, await safeCompose({ kind: 'handoff' }, cc), 'handoff', context, /*updateState*/ false);
}

async function reply(
  db: SupabaseClient,
  ctx: OrchestratorCtx,
  text: string,
  nextState: BotState,
  context: Record<string, unknown>,
  updateState = true
): Promise<void> {
  const sent = await sendText(ctx.phoneNumberId, ctx.customerWaId, text);
  await db.from('messages').insert({
    conversation_id: ctx.conversationId,
    merchant_id: ctx.merchantId,
    direction: 'outbound',
    sender: 'bot',
    type: 'text',
    body: text,
    wa_message_id: sent.waMessageId,
    status: sent.waMessageId ? 'sent' : 'queued',
  });
  if (updateState) {
    await db.from('conversations').update({ current_state: nextState, context }).eq('id', ctx.conversationId);
  }
}

/** Like reply(), but sends a product image with the text as caption. */
async function replyImage(
  db: SupabaseClient,
  ctx: OrchestratorCtx,
  link: string,
  caption: string,
  nextState: BotState,
  context: Record<string, unknown>,
  updateState = true
): Promise<void> {
  const sent = await sendImage(ctx.phoneNumberId, ctx.customerWaId, link, caption);
  await db.from('messages').insert({
    conversation_id: ctx.conversationId,
    merchant_id: ctx.merchantId,
    direction: 'outbound',
    sender: 'bot',
    type: 'image',
    body: caption,
    wa_message_id: sent.waMessageId,
    status: sent.waMessageId ? 'sent' : 'queued',
  });
  if (updateState) {
    await db.from('conversations').update({ current_state: nextState, context }).eq('id', ctx.conversationId);
  }
}

/** Like reply(), but as reply buttons: one message instead of a question plus its clarifications (M4). */
async function replyButtons(
  db: SupabaseClient,
  ctx: OrchestratorCtx,
  body: string,
  buttons: { id: string; title: string }[],
  nextState: BotState,
  context: Record<string, unknown>
): Promise<void> {
  const sent = await sendButtons(ctx.phoneNumberId, ctx.customerWaId, body, buttons);
  await db.from('messages').insert({
    conversation_id: ctx.conversationId,
    merchant_id: ctx.merchantId,
    direction: 'outbound',
    sender: 'bot',
    type: 'interactive',
    body: `${body} [${buttons.map((b) => b.title).join(' / ')}]`,
    wa_message_id: sent.waMessageId,
    status: sent.waMessageId ? 'sent' : 'queued',
  });
  await db.from('conversations').update({ current_state: nextState, context }).eq('id', ctx.conversationId);
}

const PAY_COD = 'pay_cod';
const PAY_BANK = 'pay_bank';

interface BankRow { id: string; bank_name: string; account_title: string; account_number: string; iban?: string | null }
/**
 * "haan", "ji", "jee", "g", "ok", "theek hai": a yes to the COD-only question, or to the price on the
 * table while haggling. Whole-message anchored (free-text rule).
 */
// Whole-message yes only: "ji nahi", "ok pehle size batao" and "han lekin kitne din?" must NOT
// place an order. Anchored at both ends, and any negation word refuses outright.
const YES_RE = /^\s*(haan|han|ha|ji|jee|g|ok|okay|theek|thik|yes|confirm|kar\s*do|kar\s*dein)(\s+(hai|h|bhai|ji|jee|g|na|haan|han))?\s*[.!]*\s*$/i;
const NO_RE = /\b(nahi|nai|nahin|mat|no|nope|rehne|rehnay|abhi nahi)\b/i;
const isPlainYes = (txt: string): boolean => YES_RE.test(txt) && !NO_RE.test(txt);

/**
 * The ways this shop takes payment (P2 step 5, enforced): COD only while `settings.codEnabled` is
 * not false, bank transfer only with an active bank account. The default account comes first.
 */
async function paymentMethods(db: SupabaseClient, merchantId: string): Promise<{ cod: boolean; bank: BankRow | null; instructions: string | null; kinds: PaymentMethodKind[] }> {
  const [m, bank] = await Promise.all([
    db.from('merchants').select('settings').eq('id', merchantId).maybeSingle(),
    db.from('bank_accounts').select('*').eq('merchant_id', merchantId).eq('is_active', true).order('is_default', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const settings = (m.data?.settings ?? {}) as { codEnabled?: boolean; paymentInstructions?: string };
  const cod = codOn(settings);
  const kinds: PaymentMethodKind[] = [...(cod ? ['cod' as const] : []), ...(bank.data ? ['bank' as const] : [])];
  return { cod, bank: (bank.data as BankRow | null) ?? null, instructions: settings.paymentInstructions?.trim() || null, kinds };
}

/** Place the bank-transfer order and send the details + screenshot ask as ONE message (M4 cost rule). */
async function startBankPayment(db: SupabaseClient, ctx: OrchestratorCtx, cc: ComposeContext, orderId: string, bank: BankRow, instructions: string | null, context: Record<string, unknown>, prefix = ''): Promise<void> {
  const res = await confirmBankOrder(db, { merchantId: ctx.merchantId }, orderId, bank.id, cc.businessName);
  if (res === OUT_OF_STOCK) {
    await reply(db, ctx, SOLD_OUT_MSG, 'browsing', {});
    return;
  }
  if (!res) {
    await reply(db, ctx, await safeCompose({ kind: 'clarify' }, cc), 'browsing', context);
    return;
  }
  const bctx = { ...context, pendingOrderId: orderId, pendingPaymentId: res.paymentId, paymentMethod: 'bank_transfer' };
  await reply(db, ctx, `${prefix}${bankDetailsText(bank, rupees(res.total), instructions)}\n\n${await safeCompose({ kind: 'bank_await' }, cc)}`, 'awaiting_payment_proof', bctx);
}

/**
 * Ask how the buyer wants to pay — offering only the methods the merchant enabled. Both: two
 * buttons (one message, no "COD matlab?" round-trips). COD only: a text confirm. Bank only: no
 * question at all, straight to the details. Neither: the merchant has to sort it out (readiness
 * blocks going live in this state, so this is a safety net).
 */
async function askPaymentMethod(db: SupabaseClient, ctx: OrchestratorCtx, cc: ComposeContext, totalPaisa: number, context: Record<string, unknown>): Promise<void> {
  const pm = await paymentMethods(db, ctx.merchantId);
  const orderId = context.pendingOrderId as string | undefined;
  if (pm.kinds.length === 0 || !orderId) {
    // Two different problems (review P2-16): no way to pay, or the draft order went missing.
    await handoff(db, ctx, cc, context, 'selecting_payment', !orderId
      ? 'The order being built could not be found, so the bot handed this chat to you. Please take the order by hand.'
      : 'No payment method is enabled: turn on Cash on Delivery or add a bank account in Settings.');
    return;
  }
  if (!pm.cod && pm.bank) {
    await startBankPayment(db, ctx, cc, orderId, pm.bank, pm.instructions, context, `Aapke order ka total Rs ${rupees(totalPaisa)} hai. Payment bank transfer se hogi.\n\n`);
    return;
  }
  const text = await safeCompose({ kind: 'ask_payment_method', priceRupees: rupees(totalPaisa), methods: pm.kinds }, cc);
  if (pm.bank) {
    await replyButtons(db, ctx, text, [{ id: PAY_COD, title: 'Cash on Delivery' }, { id: PAY_BANK, title: 'Bank Transfer' }], 'selecting_payment', context);
  } else {
    await reply(db, ctx, text, 'selecting_payment', context);
  }
}

// ── Phase-4 state handlers ────────────────────────────────────────────────────

// NOTE: these run on address/free-text too — keep patterns multi-word or unambiguous
// (e.g. "Malik" is a common name; "Band Road" is a real street) to avoid false triggers.
// P8.3: whole-message status questions. Anchored, so an address line never matches.
const STATUS_RE = /^\s*(status|order status|order ka status|mera order|mera order kahan hai|order kahan hai)\s*\??\s*$/i;

/** The buyer's latest placed order with this shop, in Roman Urdu; template only, no LLM call. */
async function orderStatusReply(db: SupabaseClient, ctx: OrchestratorCtx, context: Record<string, unknown>, state: BotState, claimPaid = false): Promise<void> {
  const { data: o } = await db.from('orders').select('order_number, status').eq('merchant_id', ctx.merchantId).eq('customer_id', ctx.customerId)
    .not('order_number', 'is', null).order('placed_at', { ascending: false }).limit(1).maybeSingle();
  const spec: ReplySpec = { kind: 'order_status', orderNumber: (o?.order_number as string | null) ?? null, status: (o?.status as string | null) ?? null, claimPaid };
  await reply(db, ctx, fallbackText(spec), state, context, false);
}

/** P8.5: the last 12 lines of this chat before the current message, each trimmed to 300 characters, oldest first. */
async function recentHistory(db: SupabaseClient, conversationId: string, currentWaMessageId: string): Promise<string[]> {
  const { data } = await db.from('messages').select('direction, body, wa_message_id').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(13);
  return (data ?? [])
    .filter((m) => m.wa_message_id !== currentWaMessageId && typeof m.body === 'string' && m.body.trim())
    .slice(0, 12)
    .reverse()
    .map((m) => `${m.direction === 'inbound' ? 'Customer' : 'Bot'}: ${String(m.body).replace(/\s+/g, ' ').trim().slice(0, 300)}`);
}

// P5: whole-message keywords only, so "band karo" alone is an opt-out while "order band karo" stays a cancel.
const STOP_RE = /^\s*(stop|unsubscribe|band karo|bandh karo|msg mat karo)\s*$/i;
const START_RE = /^\s*(start|shuru)\s*$/i;

/** One goodbye, then silence for good (until "start"). Shared by the keyword and the classifier. */
/**
 * Cancel the order this chat is checking out (draft/confirmed/awaiting_payment): stock back, history
 * row, merchant told, open negotiations abandoned. Shared by "cancel" and by an opt-out mid-checkout,
 * so a buyer who leaves never strands a placed order with its stock reserved.
 */
async function cancelPending(db: SupabaseClient, ctx: OrchestratorCtx, context: Record<string, unknown>, note: string): Promise<void> {
  const orderId = context.pendingOrderId as string | undefined;
  if (orderId) {
    const o = await db.from('orders').select('status').eq('id', orderId).eq('merchant_id', ctx.merchantId).maybeSingle();
    if (o.data && CUSTOMER_CANCELLABLE.includes(o.data.status as string)) {
      await db.from('orders').update({ status: 'cancelled' }).eq('id', orderId).eq('status', o.data.status);
      await db.rpc('release_stock', { p_order: orderId }); // no-op if nothing was reserved
      await db.from('order_status_history').insert({ order_id: orderId, from_status: o.data.status, to_status: 'cancelled', changed_by: 'customer' });
      await notify(db, ctx.merchantId, { type: 'system', title: 'Order cancelled by customer', body: note, data: { orderId } });
    }
  }
  // Abandon this conversation's open negotiations so they are not reused by a future order.
  await db.from('negotiations').update({ status: 'abandoned' }).eq('conversation_id', ctx.conversationId).in('status', ['agreed', 'ongoing']);
}

async function optOut(db: SupabaseClient, ctx: OrchestratorCtx, context: Record<string, unknown>): Promise<void> {
  await db.from('customers').update({ wa_opt_in_status: 'out', wa_opt_in_at: new Date().toISOString() }).eq('id', ctx.customerId);
  // "band karo" during checkout is both a stop and a cancel: the order must not stay placed with
  // its stock held after the buyer has gone silent on us.
  await cancelPending(db, ctx, context, 'The customer opted out of messages during checkout; the order was cancelled.');
  await reply(db, ctx, "Theek hai, aainda message nahi karenge. Shukriya! Dobara baat karni ho to 'start' likh dein.", 'completed', {});
}

const CANCEL_RE = /\bcancel\b|cancle|band kar do|band karo|rehne d|rehnay d|nahi chahiye|nai chahiye|nahin chahiye|chhor d|chor d|khatam kar|order wapis|mind badal/;
const HUMAN_RE = /insaan se|insan se|operator|agent se|baat kara|baat karwa|baat karva|complaint|shikayat|shikayet|kisi se baat|talk to (a )?(human|person)/;
const COD_RE = /\bcod\b|\bcash\b|delivery pe|delivery par|ghar pe d|hath me d/;
const BANK_RE = /\bbank\b|transfer|account|online|\biban\b/;

/** Send the COD confirmation (slip PDF + caption, or text fallback), then maybe suggest an add-on. */
async function sendCodConfirmed(
  db: SupabaseClient,
  ctx: OrchestratorCtx,
  cc: ComposeContext,
  orderId: string,
  res: { orderNumber: string; total: number; slip: string; slipKey: string | null },
  done: Record<string, unknown>
): Promise<void> {
  const url = res.slipKey ? await signedSlipUrl(db, res.slipKey) : null;
  const caption = `Order ${res.orderNumber} confirm ✅ COD par total Rs ${rupees(res.total)}. Jald deliver karenge, shukriya!`;
  if (url) {
    const sent = await sendDocument(ctx.phoneNumberId, ctx.customerWaId, url, `Order-${res.orderNumber}.pdf`, caption);
    await db.from('messages').insert({ conversation_id: ctx.conversationId, merchant_id: ctx.merchantId, direction: 'outbound', sender: 'bot', type: 'document', body: `[order slip] ${res.orderNumber}`, wa_message_id: sent.waMessageId, status: sent.waMessageId ? 'sent' : 'queued' });
    await db.from('conversations').update({ current_state: 'completed', context: done }).eq('id', ctx.conversationId);
  } else {
    await reply(db, ctx, `${caption}\n\n${res.slip}`, 'completed', done); // one message, not two (M4)
  }
  // Upsell must never break the confirmation that was already sent.
  try {
    await maybeUpsell(db, ctx, cc, orderId);
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'upsell skipped');
  }
}

/**
 * Suggest ONE cheap add-on after a confirmed order (settings.upsellEnabled, default on).
 * Saves the order's delivery details into context so an accepted upsell skips straight
 * to the payment question.
 */
async function maybeUpsell(db: SupabaseClient, ctx: OrchestratorCtx, cc: ComposeContext, orderId: string): Promise<void> {
  const m = await db.from('merchants').select('settings').eq('id', ctx.merchantId).maybeSingle();
  const s = (m.data?.settings ?? {}) as { upsellEnabled?: boolean };
  if (s.upsellEnabled === false) return;

  // Exclude everything bought in THIS conversation (any order), not just the last order —
  // never suggest something the customer already has coming.
  const convoOrders = await db.from('orders').select('id').eq('conversation_id', ctx.conversationId);
  const orderIds = (convoOrders.data ?? []).map((o) => o.id as string);
  const [order, items, prods] = await Promise.all([
    db.from('orders').select('delivery_name, delivery_phone, delivery_address, delivery_area, delivery_city').eq('id', orderId).maybeSingle(),
    db.from('order_items').select('product_id').in('order_id', orderIds.length ? orderIds : [orderId]),
    db.from('products').select('id, name, price, stock, track_stock').eq('merchant_id', ctx.merchantId).eq('is_active', true),
  ]);
  if (!order.data) return;
  const exclude = new Set((items.data ?? []).map((i) => i.product_id as string));
  const pick = pickUpsell((prods.data ?? []) as UpsellCandidate[], exclude);
  if (!pick) return;

  const delivery: Partial<DeliveryInfo> = {
    name: order.data.delivery_name,
    address: order.data.delivery_address,
    area: order.data.delivery_area,
    city: order.data.delivery_city,
    phone: order.data.delivery_phone,
  };
  await reply(
    db,
    ctx,
    await safeCompose({ kind: 'upsell', productName: pick.name, priceRupees: rupees(pick.price) }, cc),
    'browsing',
    { activeProductId: pick.id, upsell: true, delivery }
  );
}

/**
 * Escape hatch for the order-flow states (which skip intent classification):
 * the customer must ALWAYS be able to cancel or reach a human, or they are
 * trapped in "send your address / send the screenshot" loops forever.
 * Returns true when the message was consumed.
 */
async function handleEscape(
  db: SupabaseClient,
  ctx: OrchestratorCtx,
  cc: ComposeContext,
  context: Record<string, unknown>,
  message: NormalizedMessage,
  resumeFrom: BotState
): Promise<boolean> {
  // Applies to typed text AND transcribed voice notes; never to images (captions
  // on a payment screenshot must not cancel the order).
  if (message.type === 'image') return false;
  const txt = (message.text ?? '').toLowerCase();
  if (!txt) return false;

  if (HUMAN_RE.test(txt)) {
    await handoff(db, ctx, cc, context, resumeFrom);
    return true;
  }
  if (STATUS_RE.test(txt)) { // P8.3: works mid-checkout too, without leaving the state
    await orderStatusReply(db, ctx, context, resumeFrom);
    return true;
  }
  if (CANCEL_RE.test(txt)) {
    await cancelPending(db, ctx, context, 'The customer cancelled during checkout.');
    await reply(db, ctx, 'Theek hai, order cancel kar diya hai. Kabhi bhi dobara order kar sakte hain. Shukriya!', 'browsing', {});
    return true;
  }
  return false;
}

/** Delivery charge for an area (paisa), or null when the merchant marked that area as not served. */
async function getDeliveryCharge(db: SupabaseClient, merchantId: string, area: string | null, settings: unknown): Promise<number | null> {
  if (area) {
    const zones = await db.from('delivery_zones').select('area_name, charge, is_serviceable').eq('merchant_id', merchantId);
    const zone = matchZone(area, (zones.data ?? []) as Zone[]);
    if (zone) return zone.is_serviceable ? zone.charge : null;
  }
  const s = (settings ?? {}) as { defaultDeliveryCharge?: number };
  return typeof s.defaultDeliveryCharge === 'number' ? s.defaultDeliveryCharge : 0;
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

async function handleDelivery(db: SupabaseClient, ctx: OrchestratorCtx, cc: ComposeContext, context: Record<string, unknown>, settings: unknown, message: NormalizedMessage): Promise<void> {
  if (await handleEscape(db, ctx, cc, context, message, 'collecting_delivery')) return;
  let ex: DeliveryDetails;
  try {
    await chargeLlmCall();
    ex = await getLlmClient().extractDelivery(message.text ?? '', cc.history);
  } catch {
    // Re-asking would loop forever ("naam bata dein") while the AI can't read the reply.
    await handoff(db, ctx, cc, context, 'collecting_delivery', 'The AI is unavailable, so the bot could not read the delivery details.');
    return;
  }
  const prev = (context.delivery ?? {}) as Partial<DeliveryInfo>;
  const delivery: DeliveryInfo = {
    name: ex.name ?? prev.name ?? null,
    address: ex.address ?? prev.address ?? null,
    area: ex.area ?? prev.area ?? null,
    city: ex.city ?? prev.city ?? null,
    // Default to the customer's WhatsApp number (their real phone) if they didn't type one.
    phone: ex.phone ?? prev.phone ?? ctx.customerWaId ?? null,
  };
  const newCtx = { ...context, delivery };
  const missing = !delivery.name ? 'naam' : !delivery.address ? 'poora address' : !delivery.area ? 'area/shehar' : null;
  if (missing) {
    await reply(db, ctx, await safeCompose({ kind: 'ask_delivery_missing', missing }, cc), 'collecting_delivery', newCtx);
    return;
  }
  const charge = await getDeliveryCharge(db, ctx.merchantId, delivery.area, settings);
  if (charge === null) {
    // Area not served: say so and take another address — never charge the default for it.
    await reply(db, ctx, notServedMsg(delivery.area!), 'collecting_delivery', { ...newCtx, delivery: { ...delivery, address: null, area: null, city: null } });
    return;
  }
  const order = await createDraftOrder(db, ctx, delivery, charge);
  if (!order) {
    await reply(db, ctx, await safeCompose({ kind: 'clarify' }, cc), 'browsing', newCtx);
    return;
  }
  await askPaymentMethod(db, ctx, cc, order.total, { ...newCtx, pendingOrderId: order.orderId });
}

async function handlePayment(db: SupabaseClient, ctx: OrchestratorCtx, cc: ComposeContext, context: Record<string, unknown>, message: NormalizedMessage): Promise<void> {
  if (await handleEscape(db, ctx, cc, context, message, 'selecting_payment')) return;
  const orderId = context.pendingOrderId as string | undefined;
  if (!orderId) {
    await reply(db, ctx, await safeCompose({ kind: 'clarify' }, cc), 'browsing', context);
    return;
  }
  const txt = (message.text ?? '').toLowerCase();
  // A button tap carries its id only in the raw payload (parse.ts puts the title in `text`).
  const tapped = (message.raw as { interactive?: { button_reply?: { id?: string } } })?.interactive?.button_reply?.id;
  const pm = await paymentMethods(db, ctx.merchantId);
  const codMention = tapped === PAY_COD || (!tapped && COD_RE.test(txt));
  const bankMention = tapped === PAY_BANK || (!tapped && BANK_RE.test(txt));
  // "cash nahi, bank se karonga" mentions BOTH — respect negation; if still ambiguous, ask again.
  let wantsCod = codMention && !bankMention;
  let wantsBank = bankMention && !codMention;
  if (codMention && bankMention) {
    if (/(cash|cod)\s+(nahi|nai|nahin)/.test(txt)) wantsBank = true;
    else if (/(bank|transfer|online)\s+(nahi|nai|nahin)/.test(txt)) wantsCod = true;
    // otherwise both stay false → falls through to the re-ask below
  }
  // With COD the only method, the question was "confirm?" — a plain yes is a yes.
  if (!wantsCod && !wantsBank && pm.cod && !pm.bank && isPlainYes(txt)) wantsCod = true;

  // Only the methods the merchant enabled (P2 step 5). A disabled method is explained, then the other is used.
  if (wantsCod && !pm.cod) {
    if (!pm.bank) { await handoff(db, ctx, cc, context, 'selecting_payment', 'No payment method is enabled: turn on Cash on Delivery or add a bank account in Settings.'); return; }
    await startBankPayment(db, ctx, cc, orderId, pm.bank, pm.instructions, context, 'Maazrat, Cash on Delivery available nahi hai — payment bank transfer se hogi.\n\n');
    return;
  }

  if (wantsCod) {
    const res = await confirmCodOrder(db, { merchantId: ctx.merchantId }, orderId, cc.businessName);
    const done = { ...context, pendingOrderId: undefined };
    if (res === OUT_OF_STOCK) {
      await reply(db, ctx, SOLD_OUT_MSG, 'browsing', {});
    } else if (res) {
      await sendCodConfirmed(db, ctx, cc, orderId, res, done);
    } else {
      await reply(db, ctx, await safeCompose({ kind: 'clarify' }, cc), 'browsing', done);
    }
    return;
  }
  if (wantsBank) {
    if (!pm.bank) {
      if (!pm.cod) { await handoff(db, ctx, cc, context, 'selecting_payment', 'No payment method is enabled: turn on Cash on Delivery or add a bank account in Settings.'); return; }
      await reply(db, ctx, 'Maazrat, abhi sirf Cash on Delivery available hai. COD karein?', 'selecting_payment', context);
      return;
    }
    await startBankPayment(db, ctx, cc, orderId, pm.bank, pm.instructions, context);
    return;
  }
  const o = await db.from('orders').select('total').eq('id', orderId).single();
  await askPaymentMethod(db, ctx, cc, o.data?.total ?? 0, context);
}

async function handlePaymentProof(db: SupabaseClient, ctx: OrchestratorCtx, cc: ComposeContext, context: Record<string, unknown>, message: NormalizedMessage): Promise<void> {
  if (await handleEscape(db, ctx, cc, context, message, 'awaiting_payment_proof')) return;
  const orderId = context.pendingOrderId as string | undefined;
  // Customer changed their mind: "COD kar dein" (typed or voice) while we wait for a screenshot → switch the order.
  if (orderId && message.type !== 'image' && message.text && COD_RE.test(message.text.toLowerCase()) && !BANK_RE.test(message.text.toLowerCase())) {
    if (!(await paymentMethods(db, ctx.merchantId)).cod) {
      // COD is switched off for this shop (P2 step 5): the bank order stands.
      await reply(db, ctx, 'Maazrat, Cash on Delivery available nahi hai. Bank transfer kar ke screenshot bhej dein.', 'awaiting_payment_proof', context);
      return;
    }
    const res = await switchBankOrderToCod(db, { merchantId: ctx.merchantId }, orderId, cc.businessName);
    if (res) {
      await sendCodConfirmed(db, ctx, cc, orderId, res, { ...context, pendingOrderId: undefined, pendingPaymentId: undefined, paymentMethod: 'cod' });
      return;
    }
  }
  if (message.type === 'image' && orderId) {
    // Download the screenshot from Meta → store privately in Supabase Storage → record the claim.
    const mediaId = (message.raw as { image?: { id?: string } })?.image?.id ?? null;
    const payRes = await db.from('payments').select('id, amount').eq('order_id', orderId).maybeSingle();
    const pid = (context.pendingPaymentId as string | undefined) ?? payRes.data?.id;
    const amount = payRes.data?.amount ?? 0;
    let ref: string | null = null;
    if (mediaId) {
      const media = await downloadWhatsAppMedia(mediaId, ctx.phoneNumberId);
      if (media) ref = await uploadScreenshot(db, ctx.merchantId, orderId, media.buffer, media.mimeType);
    }
    if (pid) {
      await db.from('payment_claims').insert({ payment_id: pid, order_id: orderId, merchant_id: ctx.merchantId, screenshot_url: ref, amount, status: 'claimed' });
      await db.from('payments').update({ status: 'claimed', claimed_at: new Date().toISOString(), screenshot_url: ref }).eq('id', pid);
      await db.from('orders').update({ payment_status: 'claimed' }).eq('id', orderId);
      await notify(db, ctx.merchantId, { type: 'payment_claim', title: 'Payment claim', body: 'Customer sent a payment screenshot — verify it.', data: { orderId, paymentId: pid } });
    }
    await reply(db, ctx, await safeCompose({ kind: 'payment_received' }, cc), 'awaiting_payment_proof', context);
    return;
  }
  // no image yet → ask for the screenshot
  await reply(db, ctx, await safeCompose({ kind: 'bank_await' }, cc), 'awaiting_payment_proof', context);
}
