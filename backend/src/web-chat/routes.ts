import type { FastifyError, FastifyInstance, FastifyRequest } from 'fastify';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { BotState } from '@app/shared';
import { serialize } from '../lib/keyed-queue';
import { logger } from '../lib/logger';
import { notify } from '../lib/notify';
import { getServiceClient } from '../lib/supabase';
import { cut, storable } from '../lib/text';
import { addressOf, tooMany } from '../lib/too-many';
import { fallbackText, ORDER_FLOW_STATES, PROOF_CLOSED_NOTE, runOrchestrator } from '../orchestrator/orchestrator';
import { recordPaymentProof } from '../orchestrator/payment-service';
import type { NormalizedMessage } from '../whatsapp/types';
import { hostOf, markSeen, openShop, siteFor, type Shop, type Site } from './access';
import { readChat, visitorId, type WebMessage } from './channel';
import { takeMessage } from './messages';

/**
 * What the chat box on a shop's website calls (site/widget.js). Everything a visitor sends is untrusted.
 *
 * Two switches must both be on, and anything missing means off (access.ts):
 *   the founders'  platform_settings 'website_chat' = { on: boolean, shops: [merchant id, …] }
 *   the merchant's merchants.settings.websiteChat   = { enabled: boolean }
 * The addresses it answers on are rows of website_sites. An unpaid shop has no chat.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/**
 * Every limit but the monthly one (messages.ts). The address limits keep one person from using up a shop's
 * month. Mobile networks put many customers behind one address, so they are wide, and counted per shop.
 */
export const LIMITS = { messagesPerMinute: 10, answersPerDay: 40, newChatsPerHour: 60, answersPerAddressPerDay: 200, screenshotsPerDay: 5 };

const SLOW_DOWN = 'Thoda ruk kar likhein, shukriya.';
const TOO_OLD = 'Ye message purana ho gaya hai. Apni baat dobara likh dein.';
const NOT_NOW = 'Maazrat, is waqt chat par jawab nahi de sakte. Baraye meharbani shop se phone ya WhatsApp par rabta karein.';
/** A visitor until they give a name for an order. */
const NO_NAME = 'Website visitor';
const NOTHING_OWED = 'Abhi koi order payment ke intezar mein nahi hai.';
const OWNER_WILL_REPLY = 'Shukriya! Baqi baat malik khud karenge, thodi dair mein yahin reply aayega.';

/** What is written to the database: without what it refuses, which would fail again at every "Dobara bhejein". */
const Text = z.string().transform(storable).pipe(z.string().trim().min(1).max(1000));
const Incoming = z.object({
  id: z.string().regex(/^[\w-]{8,64}$/),
  after: z.string().datetime({ offset: true }).optional(),
  /** The newest message on their screen when they wrote this. */
  seen: z.string().datetime({ offset: true }).optional(),
  text: Text,
  /** Set when a reply button was tapped; `text` is then its title. */
  buttonId: z.string().max(200).optional(),
});
const After = Incoming.pick({ after: true });
/** A payment screenshot. The chat box makes every picture a JPEG of at most 1600 pixels first, so anything else is not from it. */
const MAX_PROOF_BYTES = 2 * 1024 * 1024;
const Proof = Incoming.pick({ id: true, after: true }).extend({ image: z.string().min(100).max(Math.ceil(MAX_PROOF_BYTES / 3) * 4) });
/** A JPEG whose parts lead to a picture with a size. The first bytes alone would let any file be filed as somebody's payment. */
export function isJpeg(b: Buffer): boolean {
  if (b.length < 4 || b.readUInt16BE(0) !== 0xffd8) return false;
  for (let i = 2; i + 9 <= b.length && b[i] === 0xff; i += 2 + b.readUInt16BE(i + 2)) {
    const part = b[i + 1]!;
    if (part >= 0xc0 && part <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(part)) return b.readUInt16BE(i + 5) > 0 && b.readUInt16BE(i + 7) > 0;
  }
  return false;
}
const KEY_RE = /^[0-9a-f]{64}$/;

interface Chat { id: string; customer_id: string; status: string; current_state: string; context: Record<string, unknown> | null; unread_count: number | null; customers: { is_blocked: boolean | null } | null }
const CHAT_COLS = 'id, customer_id, status, current_state, context, unread_count, customers(is_blocked)';

/** The visitor's chat at this shop, or null when they have not written yet. */
async function chatOf(db: SupabaseClient, merchantId: string, waId: string, site: Site | null): Promise<Chat | null> {
  const customer = await db.from('customers').select('id').eq('merchant_id', merchantId).eq('wa_id', waId).maybeSingle();
  if (customer.error) throw new Error(`website visitor lookup failed: ${customer.error.message}`);
  if (!customer.data) return null;
  const chat = await db.from('conversations').select(CHAT_COLS).eq('customer_id', customer.data.id).neq('status', 'closed').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (chat.error) throw new Error(`website chat lookup failed: ${chat.error.message}`);
  return (chat.data as unknown as Chat | null) ?? newChat(db, merchantId, customer.data.id as string, site);
}

async function newChat(db: SupabaseClient, merchantId: string, customerId: string, site: Site | null): Promise<Chat> {
  const { data, error } = await db.from('conversations')
    .insert({ merchant_id: merchantId, customer_id: customerId, channel: 'website', site: site?.host ?? null, status: 'bot_active', current_state: 'greeting', context: {}, unread_count: 0 })
    .select(CHAT_COLS).single();
  if (error) throw new Error(`website chat not created: ${error.message}`);
  return data as unknown as Chat;
}

/** A visitor's first message. Null when no new chat may start; chats already open are never cut off. */
async function startChat(db: SupabaseClient, shop: Shop, site: Site | null, waId: string, ip: string): Promise<Chat | null> {
  if (tooMany(`new:${shop.merchantId}:${addressOf(ip)}`, LIMITS.newChatsPerHour, HOUR)) return null;
  const customer = await db.from('customers').insert({ merchant_id: shop.merchantId, wa_id: waId, name: NO_NAME }).select('id').single();
  if (customer.error) throw new Error(`website visitor not created: ${customer.error.message}`);
  return newChat(db, shop.merchantId, customer.data.id as string, site);
}

interface Answer {
  messages: WebMessage[];
  /** The owner has this chat: the chat box then asks for news more often. */
  live: boolean;
  /** The number of the order that waits for its payment screenshot: the chat box shows the button to send one, and for which. */
  proof?: string | false;
  /** The message was not taken, and can be sent again in a moment. */
  again?: true;
}
/** A line for this visitor only: it is not part of the chat and not saved. */
const aside = (text: string): Answer => ({ messages: [{ id: `aside-${Date.now()}`, at: '', from: 'shop', text }], live: false });

/** The visitor's newest order that still waits for a payment screenshot. One whose screenshot has arrived is the owner's to check. */
async function owedOrder(db: SupabaseClient, chat: Chat): Promise<{ id: string; order_number: string } | null> {
  const { data, error } = await db.from('orders').select('id, order_number').eq('customer_id', chat.customer_id).eq('status', 'awaiting_payment').neq('payment_status', 'claimed').order('placed_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`website order lookup failed: ${error.message}`);
  return data as { id: string; order_number: string } | null;
}

async function answerFor(db: SupabaseClient, chat: Chat, after?: string): Promise<Answer> {
  const [messages, owed] = await Promise.all([readChat(db, chat.id, after), owedOrder(db, chat)]);
  return { messages, live: chat.status === 'human_takeover', proof: owed?.order_number ?? false };
}

export async function webChatRoutes(app: FastifyInstance): Promise<void> {
  const db = getServiceClient();
  const shopId = (req: FastifyRequest): string => (req.params as { shop: string }).shop;

  const siteOf = (req: FastifyRequest, shop: Shop) => siteFor(shop, hostOf(req.headers.origin ?? ''), req.headers['x-site']);

  // The browser says which website the page is on. Any other website is refused, so a copied line does nothing there.
  app.addHook('onRequest', async (req, reply) => {
    const { origin } = req.headers;
    // On a refusal too, or the browser hides it from the chat box, which then could not say that the chat is closed.
    if (origin) reply.headers({ 'access-control-allow-origin': origin, vary: 'Origin, x-visitor, x-site', 'cache-control': 'no-store', 'access-control-allow-headers': 'content-type, x-visitor, x-site', 'access-control-max-age': '600' });
    if (req.method === 'OPTIONS') return; // answered below, with nothing about the shop
    const shop = await openShop(db, shopId(req));
    if (!origin || !shop || siteOf(req, shop) === undefined) return reply.code(403).send({ error: 'not_allowed_here' });
  });
  // A visitor is told that it failed, never the database's own words. What they did wrong themselves keeps its answer.
  app.setErrorHandler((err: FastifyError, req, reply) => {
    if ((err.statusCode ?? 500) < 500) throw err;
    req.log.error({ err }, 'website chat failed');
    return reply.code(500).send({ error: 'failed' });
  });
  const base = '/api/v1/web-chat/:shop';
  app.options(base, async (_req, reply) => reply.code(204).send());
  app.options(`${base}/messages`, async (_req, reply) => reply.code(204).send());
  app.options(`${base}/proof`, async (_req, reply) => reply.code(204).send());

  /** Asked on every page view, so it creates nothing. No answer means no chat icon. */
  app.get(base, async (req) => {
    markSeen(db, shopId(req), hostOf(req.headers.origin!));
    const shop = (await openShop(db, shopId(req)))!;
    return { name: siteOf(req, shop)?.name ?? shop.name };
  });

  app.get(`${base}/messages`, async (req, reply): Promise<Answer | undefined> => {
    const key = req.headers['x-visitor'];
    const query = After.safeParse(req.query);
    if (typeof key !== 'string' || !KEY_RE.test(key) || !query.success) return reply.code(400).send({ error: 'bad_request' });
    const chat = await chatOf(db, shopId(req), visitorId(key), siteOf(req, (await openShop(db, shopId(req)))!) ?? null);
    return chat ? answerFor(db, chat, query.data.after) : { messages: [], live: false };
  });

  app.post(`${base}/messages`, async (req, reply): Promise<Answer | undefined> => {
    const key = req.headers['x-visitor'];
    const body = Incoming.safeParse(req.body);
    if (typeof key !== 'string' || !KEY_RE.test(key) || !body.success) return reply.code(400).send({ error: 'bad_message' });
    const waId = visitorId(key);
    let answer: Answer | undefined;
    // One message of a visitor at a time, as the webhook does per buyer: two at once would read the same chat state.
    // A failure is a 500, and the chat box then offers to send the same message again.
    await serialize(`${shopId(req)}:${waId}`, async () => {
      const shop = (await openShop(db, shopId(req)))!;
      answer = await turn(db, shop, siteOf(req, shop) ?? null, waId, req.ip, body.data);
    });
    return answer;
  });

  app.post(`${base}/proof`, { bodyLimit: MAX_PROOF_BYTES * 2 }, async (req, reply): Promise<Answer | undefined> => {
    const key = req.headers['x-visitor'];
    const body = Proof.safeParse(req.body);
    const picture = body.success ? Buffer.from(body.data.image, 'base64') : null;
    if (typeof key !== 'string' || !KEY_RE.test(key) || !body.success || !picture || !isJpeg(picture)) return reply.code(400).send({ error: 'bad_picture' });
    const waId = visitorId(key);
    let answer: Answer | undefined;
    await serialize(`${shopId(req)}:${waId}`, async () => {
      const shop = (await openShop(db, shopId(req)))!;
      answer = await proof(db, shop, siteOf(req, shop) ?? null, waId, picture, body.data);
    });
    return answer;
  });
}

/**
 * A payment screenshot from the website. No AI sees it and it uses none of the shop's messages, so it works while the owner
 * has the chat too. It is taken only while an order of this visitor waits for one: the shop's storage is not open to anybody else.
 */
async function proof(db: SupabaseClient, shop: Shop, site: Site | null, waId: string, picture: Buffer, msg: z.infer<typeof Proof>): Promise<Answer> {
  const { merchantId } = shop;
  const chat = await chatOf(db, merchantId, waId, site);
  if (!chat) return aside(NOTHING_OWED);
  const messageId = `web:${chat.id}:${msg.id}`;
  const again = await db.from('messages').select('id').eq('wa_message_id', messageId).maybeSingle();
  if (again.data) return answerFor(db, chat, msg.after); // the same picture sent twice
  const owed = await owedOrder(db, chat);
  if (!owed) return aside(NOTHING_OWED);
  const { data: pay, error } = await db.from('payments').select('id, amount').eq('order_id', owed.id).maybeSingle();
  if (error) throw new Error(`website payment lookup failed: ${error.message}`);
  if (!pay) { // as on WhatsApp: the buyer cannot fix this, the owner can
    if (chat.status === 'bot_active') await handToOwner(db, merchantId, chat, `A payment screenshot was sent for order ${owed.order_number}, but the order has no payment record, so it could not be filed. Please ask the customer for it.`);
    return answerFor(db, (await chatOf(db, merchantId, waId, site)) ?? chat, msg.after);
  }
  if (tooMany(`proof:${chat.id}`, LIMITS.screenshotsPerDay, DAY)) return aside(NOT_NOW);
  // A failure is a 500, and the chat box offers to send the same picture again.
  const filed = await recordPaymentProof(db, merchantId, owed.id, { buffer: picture, mimeType: 'image/jpeg' }, pay);
  if (!filed) throw new Error('website payment screenshot not saved');
  const row = { conversation_id: chat.id, merchant_id: merchantId };
  await db.from('messages').insert({ ...row, direction: 'inbound', sender: 'customer', type: 'image', raw_type: 'image', body: 'Payment screenshot', wa_message_id: messageId, status: 'delivered' });
  if (filed === 'closed') {
    await handToOwner(db, merchantId, chat, PROOF_CLOSED_NOTE(owed.order_number));
    return answerFor(db, (await chatOf(db, merchantId, waId, site)) ?? chat, msg.after);
  }
  await db.from('messages').insert({ ...row, direction: 'outbound', sender: 'bot', type: 'text', body: `Order ${owed.order_number}: ${fallbackText({ kind: 'payment_received' })}`, status: 'sent' });
  await db.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', chat.id);
  return answerFor(db, chat, msg.after);
}

const nameIn = (chat: Chat): string | null => {
  const name = (chat.context?.delivery as { name?: unknown } | undefined)?.name;
  return typeof name === 'string' && name.trim() ? cut(name.trim(), 80) : null;
};

async function turn(db: SupabaseClient, shop: Shop, site: Site | null, waId: string, ip: string, msg: z.infer<typeof Incoming>): Promise<Answer> {
  const { merchantId } = shop;
  const chat = (await chatOf(db, merchantId, waId, site)) ?? (await startChat(db, shop, site, waId, ip));
  if (!chat) return aside(NOT_NOW);
  const bot = chat.status === 'bot_active' && !chat.customers?.is_blocked; // to somebody the owner blocked nobody answers, and it costs the shop nothing

  const recent = await db.from('messages').select('wa_message_id, direction, sender, created_at').eq('conversation_id', chat.id).order('created_at', { ascending: false }).limit(200);
  if (recent.error) throw new Error(`website chat history failed: ${recent.error.message}`);
  const rows = recent.data as { wa_message_id: string | null; direction: string; sender: string; created_at: string }[];
  const since = (ms: number) => rows.filter((m) => Date.parse(m.created_at) > Date.now() - ms);

  // `wa_message_id` is unique across every shop and this id is the browser's own, so the chat is part of it.
  const messageId = `web:${chat.id}:${msg.id}`;
  const at = rows.findIndex((m) => m.wa_message_id === messageId);
  // Every message is answered before the next one is taken, so what follows an answered one is the answer. A later answer is to a later message.
  const answered = at > 0 && rows[at - 1]!.direction === 'outbound';
  // They have written more since: sent again now, an old "haan" would be the answer to what was asked last.
  if (at > 0 && !answered && rows.slice(0, at).some((m) => m.direction === 'inbound')) return aside(TOO_OLD);
  const type = msg.buttonId ? 'interactive' : 'text';

  if (at < 0) {
    if (since(MINUTE).filter((m) => m.direction === 'inbound').length >= LIMITS.messagesPerMinute) return { ...aside(SLOW_DOWN), again: true };
    if (bot && tooMany(`answer:${merchantId}:${addressOf(ip)}`, LIMITS.answersPerAddressPerDay, DAY)) return aside(NOT_NOW);
    const saved = await db.from('messages').insert({ conversation_id: chat.id, merchant_id: merchantId, direction: 'inbound', sender: 'customer', type, raw_type: type, body: msg.text, wa_message_id: messageId, status: 'delivered' });
    if (saved.error) throw new Error(`website message not saved: ${saved.error.message}`);
    await db.from('conversations').update({ last_message_at: new Date().toISOString(), window_expires_at: new Date(Date.now() + DAY).toISOString() }).eq('id', chat.id);
  }

  if (!answered) { // sent again with no answer yet: the server stopped, or failed, in the middle of the first try
    const released = Date.parse(String(chat.context?.releasedAt ?? '')) || 0; // after "Hand back" the day's answers start again
    if (bot && since(DAY).filter((m) => m.sender === 'bot' && Date.parse(m.created_at) > released).length >= LIMITS.answersPerDay) {
      await handToOwner(db, merchantId, chat, `A website visitor has had ${LIMITS.answersPerDay} answers from the bot today, so the bot handed this chat to you.`);
    // Sent again, it was counted the first time. An order being placed is finished even with no messages left, as on WhatsApp.
    } else if (bot && at < 0 && !(await takeMessage(db, merchantId)) && !ORDER_FLOW_STATES.includes(chat.current_state as BotState)) {
      await handToOwner(db, merchantId, chat, 'Your website messages for this month are used up, so the bot handed this chat to you. You can buy more in Billing.');
    } else {
      const raw = { id: messageId, from: waId, type, ...(msg.buttonId ? { interactive: { button_reply: { id: msg.buttonId, title: msg.text } } } : {}) };
      const early = !!msg.seen && (at < 0 ? rows : rows.slice(at + 1)).some((m) => m.direction === 'outbound' && Date.parse(m.created_at) > Date.parse(msg.seen!));
      const message: NormalizedMessage = { waMessageId: messageId, from: waId, type, rawType: type, text: msg.text, profileName: null, raw, early };
      await runOrchestrator(db, { merchantId, conversationId: chat.id, phoneNumberId: `web:${merchantId}`, customerId: chat.customer_id, customerWaId: waId, site }, message);
    }
  }
  const now = (await chatOf(db, merchantId, waId, site)) ?? chat;
  // The name they just gave for the delivery, so that the inbox is not a list of "Website visitor". Once: later names are the order's.
  const name = nameIn(now);
  if (name && !nameIn(chat)) await db.from('customers').update({ name }).eq('id', chat.customer_id).eq('name', NO_NAME);
  return answerFor(db, now, msg.after);
}

/** One visitor may not use up the shop's AI budget: past the day's answers, the owner has the chat. */
async function handToOwner(db: SupabaseClient, merchantId: string, chat: Chat, why: string): Promise<void> {
  logger.info({ conversationId: chat.id, why }, 'website chat handed to the owner');
  await db.from('conversations').update({ status: 'human_takeover', current_state: 'handoff', unread_count: (chat.unread_count ?? 0) + 1, context: { ...chat.context, resume_state: chat.current_state } }).eq('id', chat.id);
  await db.from('messages').insert({ conversation_id: chat.id, merchant_id: merchantId, direction: 'outbound', sender: 'bot', type: 'text', body: OWNER_WILL_REPLY, status: 'sent' });
  await notify(db, merchantId, {
    type: 'takeover_request',
    title: 'Bot needs help',
    body: why,
    data: { conversationId: chat.id },
  });
}
