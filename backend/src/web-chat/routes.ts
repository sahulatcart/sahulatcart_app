import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { WEBSITE_CHATS_PER_MONTH } from '@app/shared';
import { conversationsThisMonth } from '../lib/billing';
import { serialize } from '../lib/keyed-queue';
import { logger } from '../lib/logger';
import { notify } from '../lib/notify';
import { getServiceClient } from '../lib/supabase';
import { runOrchestrator } from '../orchestrator/orchestrator';
import type { NormalizedMessage } from '../whatsapp/types';
import { hostOf, markSeen, openShop, siteFor, type Shop, type Site } from './access';
import { readChat, visitorId, type WebMessage } from './channel';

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
/** Every limit but the monthly one, which is WEBSITE_CHATS_PER_MONTH in shared/src/plans.ts. */
export const LIMITS = { messagesPerMinute: 10, answersPerDay: 40, newChatsPerHour: 60 };

const SLOW_DOWN = 'Thoda ruk kar likhein, shukriya.';
const NO_NEW_CHATS = 'Maazrat, is waqt chat par jawab nahi de sakte. Baraye meharbani shop se phone ya WhatsApp par rabta karein.';
const OWNER_WILL_REPLY = 'Shukriya! Baqi baat malik khud karenge, thodi dair mein yahin reply aayega.';

const Incoming = z.object({
  id: z.string().regex(/^[\w-]{8,64}$/),
  after: z.string().datetime({ offset: true }).optional(),
  text: z.string().trim().min(1).max(1000),
  /** Set when a reply button was tapped; `text` is then its title. */
  buttonId: z.string().max(200).optional(),
});
const After = Incoming.pick({ after: true });
const KEY_RE = /^[0-9a-f]{64}$/;

// shortcut: in memory, so a restart forgets it and it holds for one backend instance only; move it to
// Postgres together with the other in-process counters (CLAUDE.md, "Inbound message pipeline").
const opened = new Map<string, { n: number; until: number }>();
/** Mobile networks put many people behind one address, so it is counted per shop, not over all shops. */
function tooManyNew(shop: Shop, ip: string): boolean {
  const now = Date.now();
  if (opened.size > 10_000) for (const [k, v] of opened) if (v.until < now) opened.delete(k);
  const key = `${shop.merchantId}:${ip}`;
  const o = opened.get(key);
  if (!o || o.until < now) { opened.set(key, { n: 1, until: now + HOUR }); return false; }
  return ++o.n > LIMITS.newChatsPerHour;
}

interface Chat { id: string; customer_id: string; status: string; current_state: string; context: Record<string, unknown> | null }
const CHAT_COLS = 'id, customer_id, status, current_state, context';

/** The visitor's chat at this shop, or null when they have not written yet. */
async function chatOf(db: SupabaseClient, merchantId: string, waId: string, site: Site | null): Promise<Chat | null> {
  const customer = await db.from('customers').select('id').eq('merchant_id', merchantId).eq('wa_id', waId).maybeSingle();
  if (customer.error) throw new Error(`website visitor lookup failed: ${customer.error.message}`);
  if (!customer.data) return null;
  const chat = await db.from('conversations').select(CHAT_COLS).eq('customer_id', customer.data.id).neq('status', 'closed').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (chat.error) throw new Error(`website chat lookup failed: ${chat.error.message}`);
  return (chat.data as Chat | null) ?? newChat(db, merchantId, customer.data.id as string, site);
}

async function newChat(db: SupabaseClient, merchantId: string, customerId: string, site: Site | null): Promise<Chat> {
  const { data, error } = await db.from('conversations')
    .insert({ merchant_id: merchantId, customer_id: customerId, channel: 'website', site: site?.host ?? null, status: 'bot_active', current_state: 'greeting', context: {}, unread_count: 0 })
    .select(CHAT_COLS).single();
  if (error) throw new Error(`website chat not created: ${error.message}`);
  return data as Chat;
}

/** A visitor's first message. Null when no new chat may start; chats already open are never cut off. */
async function startChat(db: SupabaseClient, shop: Shop, site: Site | null, waId: string, ip: string): Promise<Chat | null> {
  if (tooManyNew(shop, ip)) return null;
  const used = await conversationsThisMonth(db, shop.merchantId, 'website');
  if (used >= WEBSITE_CHATS_PER_MONTH) return null;
  const customer = await db.from('customers').insert({ merchant_id: shop.merchantId, wa_id: waId, name: 'Website visitor' }).select('id').single();
  if (customer.error) throw new Error(`website visitor not created: ${customer.error.message}`);
  const chat = await newChat(db, shop.merchantId, customer.data.id as string, site);
  if (used + 1 === WEBSITE_CHATS_PER_MONTH * 0.8 || used + 1 === WEBSITE_CHATS_PER_MONTH) {
    const full = used + 1 === WEBSITE_CHATS_PER_MONTH;
    await notify(db, shop.merchantId, {
      type: 'system',
      title: full ? 'Website chats used up for this month' : '80% of website chats used',
      body: full
        ? `All ${WEBSITE_CHATS_PER_MONTH} website chats of this month are used. New visitors are asked to call or WhatsApp you until the 1st. Open chats continue.`
        : `${used + 1} of ${WEBSITE_CHATS_PER_MONTH} website chats used this month.`,
      data: { action: 'website_usage' },
    });
  }
  return chat;
}

interface Answer { messages: WebMessage[]; /** The owner has this chat: the chat box then asks for news more often. */ live: boolean }
/** A line for this visitor only: it is not part of the chat and not saved. */
const aside = (text: string): Answer => ({ messages: [{ id: `aside-${Date.now()}`, at: '', from: 'shop', text }], live: false });

export async function webChatRoutes(app: FastifyInstance): Promise<void> {
  const db = getServiceClient();
  const shopId = (req: FastifyRequest): string => (req.params as { shop: string }).shop;

  const siteOf = (req: FastifyRequest, shop: Shop) => siteFor(shop, hostOf(req.headers.origin ?? ''), req.headers['x-site']);

  // The browser says which website the page is on. Any other website is refused, so a copied line does nothing there.
  app.addHook('onRequest', async (req, reply) => {
    const { origin } = req.headers;
    const shop = await openShop(db, shopId(req));
    if (!origin || !shop || siteOf(req, shop) === undefined) return reply.code(403).send({ error: 'not_allowed_here' });
    reply.headers({ 'access-control-allow-origin': origin, vary: 'Origin', 'access-control-allow-headers': 'content-type, x-visitor, x-site', 'access-control-max-age': '600' });
  });
  const base = '/api/v1/web-chat/:shop';
  app.options(base, async (_req, reply) => reply.code(204).send());
  app.options(`${base}/messages`, async (_req, reply) => reply.code(204).send());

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
    return chat ? { messages: await readChat(db, chat.id, query.data.after), live: chat.status === 'human_takeover' } : { messages: [], live: false };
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
}

async function turn(db: SupabaseClient, shop: Shop, site: Site | null, waId: string, ip: string, msg: z.infer<typeof Incoming>): Promise<Answer> {
  const { merchantId } = shop;
  const chat = (await chatOf(db, merchantId, waId, site)) ?? (await startChat(db, shop, site, waId, ip));
  if (!chat) return aside(NO_NEW_CHATS);

  const recent = await db.from('messages').select('wa_message_id, direction, sender, created_at').eq('conversation_id', chat.id).order('created_at', { ascending: false }).limit(200);
  if (recent.error) throw new Error(`website chat history failed: ${recent.error.message}`);
  const rows = recent.data as { wa_message_id: string | null; direction: string; sender: string; created_at: string }[];
  const since = (ms: number) => rows.filter((m) => Date.parse(m.created_at) > Date.now() - ms);

  // `wa_message_id` is unique across every shop and this id is the browser's own, so the chat is part of it.
  const messageId = `web:${chat.id}:${msg.id}`;
  const at = rows.findIndex((m) => m.wa_message_id === messageId);
  const answered = at >= 0 && rows.slice(0, at).some((m) => m.direction === 'outbound');
  const type = msg.buttonId ? 'interactive' : 'text';

  if (at < 0) {
    if (since(MINUTE).filter((m) => m.direction === 'inbound').length >= LIMITS.messagesPerMinute) return aside(SLOW_DOWN);
    const saved = await db.from('messages').insert({ conversation_id: chat.id, merchant_id: merchantId, direction: 'inbound', sender: 'customer', type, raw_type: type, body: msg.text, wa_message_id: messageId, status: 'delivered' });
    if (saved.error) throw new Error(`website message not saved: ${saved.error.message}`);
    await db.from('conversations').update({ last_message_at: new Date().toISOString(), window_expires_at: new Date(Date.now() + DAY).toISOString() }).eq('id', chat.id);
  }

  if (!answered) { // sent again with no answer yet: the server stopped, or failed, in the middle of the first try
    if (chat.status === 'bot_active' && since(DAY).filter((m) => m.sender === 'bot').length >= LIMITS.answersPerDay) await handToOwner(db, merchantId, chat);
    else {
      const raw = { id: messageId, from: waId, type, ...(msg.buttonId ? { interactive: { button_reply: { id: msg.buttonId, title: msg.text } } } : {}) };
      const message: NormalizedMessage = { waMessageId: messageId, from: waId, type, rawType: type, text: msg.text, profileName: null, raw };
      await runOrchestrator(db, { merchantId, conversationId: chat.id, phoneNumberId: `web:${merchantId}`, customerId: chat.customer_id, customerWaId: waId, site }, message);
    }
  }
  const now = await chatOf(db, merchantId, waId, site);
  return { messages: await readChat(db, chat.id, msg.after), live: now?.status === 'human_takeover' };
}

/** One visitor may not use up the shop's AI budget: past the day's answers, the owner has the chat. */
async function handToOwner(db: SupabaseClient, merchantId: string, chat: Chat): Promise<void> {
  logger.info({ conversationId: chat.id }, 'website chat reached its daily answers');
  await db.from('conversations').update({ status: 'human_takeover', current_state: 'handoff', context: { ...chat.context, resume_state: chat.current_state } }).eq('id', chat.id);
  await db.from('messages').insert({ conversation_id: chat.id, merchant_id: merchantId, direction: 'outbound', sender: 'bot', type: 'text', body: OWNER_WILL_REPLY, status: 'sent' });
  await notify(db, merchantId, {
    type: 'takeover_request',
    title: 'Bot needs help',
    body: `A website visitor has had ${LIMITS.answersPerDay} answers from the bot today, so the bot handed this chat to you.`,
    data: { conversationId: chat.id },
  });
}
