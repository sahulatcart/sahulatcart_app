import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { loadConfig } from '../config';
import { tokenForNumber } from '../whatsapp/credentials';
import { graphUrl } from '../whatsapp/meta-graph';
import { getServiceClient } from '../lib/supabase';
import { forbid, isAdminToken, isManager, requireMerchant } from '../lib/auth';
import { NEW_MERCHANT_SETTINGS, signupGate } from '../lib/signup';
import { computeReadiness } from '../lib/readiness';
import { startOfTodayKarachi } from '../lib/hours';
import { cancelOrder, markCodCollected, rejectPayment, verifyPayment, type ActionResult, type Actor } from '../orchestrator/payment-service';
import { oneSaveAtATime } from '../lib/keyed-queue';
import { canRead, forgetShops, openFor, viewFor, websiteAccess } from '../web-chat/access';
import { signedScreenshotUrl } from '../whatsapp/media';
import { sendText } from '../whatsapp/client';
import { isWebVisitor } from '../web-chat/channel';
import { parseCsv } from '../lib/csv';
import { isTrustedImageUrl, MAX_IMAGE_BYTES, productImageUrl } from '../lib/images';
import { parsePaisa } from '../lib/money';
import { codOn, IMAGE_TYPES, invalidNegotiationField, invalidPersonaField, invalidProductField, invalidSettingsField } from '../lib/validation';
import { getLlmClient } from '../llm';
import { isShopifyCsv, mapShopifyRows } from '../lib/shopify';
import { importRow, loadExisting } from '../lib/catalog-import';

const PUBLIC = new Set(['/api/v1/admin/login', '/api/v1/config']);

const startOfTodayUtc = (): string => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString();
};

const FIELD_NAME: Record<string, string> = { websiteAdvanceAbove: 'The amount for advance payment' };
const badField = (field: string) => ({ error: { code: 'BAD', message: `${FIELD_NAME[field] ?? field} is missing or invalid` } });

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  const db = getServiceClient();

  // ── Auth gate for every admin route except the public ones ──
  app.addHook('preHandler', async (req, reply) => {
    if (PUBLIC.has(req.routeOptions?.url ?? '')) return;
    return requireMerchant(req, reply);
  });

  // ── Public runtime config (Supabase URL + publishable anon key — not secret) ──
  app.get('/api/v1/config', async (_req, reply) => {
    const cfg = loadConfig();
    return reply.send({
      supabaseUrl: cfg.SUPABASE_URL,
      supabaseAnonKey: cfg.SUPABASE_ANON_KEY,
      // Self-service signup (P1): whether anyone may join, never the allow-list itself. From the panel since U3.
      signupOpen: (await signupGate(db)).SIGNUP_OPEN,
      // Web Push (P3): the public VAPID key is public by design; null means push is not set up.
      vapidPublicKey: cfg.VAPID_PUBLIC_KEY ?? null,
      // Embedded Signup (M2): the app id and configuration id are public by design; the secret never is.
      metaAppId: cfg.META_APP_ID ?? null,
      embeddedSignupConfigId: cfg.META_EMBEDDED_SIGNUP_CONFIG_ID ?? null,
      graphVersion: cfg.META_GRAPH_API_VERSION,
    });
  });

  // ── Auth (token fallback path; email/password login happens client-side via Supabase) ──
  app.post('/api/v1/admin/login', async (req, reply) => {
    if (!isAdminToken((req.body as { password?: string } | undefined)?.password, req.ip)) {
      return reply.code(401).send({ error: { code: 'BAD_LOGIN', message: 'galat password' } });
    }
    return reply.send({ token: loadConfig().ADMIN_API_TOKEN });
  });

  app.get('/api/v1/admin/me', async (req, reply) => {
    const { merchantId: mid, role, isPlatformAdmin } = req.merchantCtx!;
    // `websiteBot` ('open' | 'locked' | 'hidden') decides what the menu and the inbox show of it; unread counts as hidden, never the menu broken.
    const [m, websiteBot] = await Promise.all([
      db.from('merchants').select('id, business_name, status, settings, negotiation_defaults').eq('id', mid).maybeSingle(),
      websiteAccess(db).then((a) => viewFor(a, mid)).catch(() => 'hidden' as const),
    ]);
    return reply.send({ merchant: m.data, role, isPlatformAdmin, websiteBot });
  });

  // ── Platform-admin: create a merchant + owner user (invite-only) ──
  app.post('/api/v1/admin/merchants', async (req, reply) => {
    if (!req.merchantCtx!.isPlatformAdmin) return forbid(reply);
    const b = req.body as { businessName?: string; ownerEmail?: string; ownerPassword?: string; ownerName?: string };
    if (!b.businessName || !b.ownerEmail || !b.ownerPassword) return reply.code(400).send({ error: { code: 'BAD', message: 'businessName, ownerEmail, ownerPassword required' } });
    const created = await db.auth.admin.createUser({ email: b.ownerEmail, password: b.ownerPassword, email_confirm: true });
    if (created.error || !created.data.user) return reply.code(400).send({ error: { code: 'AUTH', message: created.error?.message ?? 'could not create user' } });
    // Bot off until onboarding, same as a self-service shop (FR-P1.5).
    const m = await db.from('merchants').insert({ business_name: b.businessName, owner_name: b.ownerName ?? null, email: b.ownerEmail, status: 'active', settings: NEW_MERCHANT_SETTINGS }).select('id').single();
    if (m.error || !m.data) { await db.auth.admin.deleteUser(created.data.user.id); return reply.code(400).send({ error: { code: 'DB', message: m.error?.message } }); }
    await db.from('merchant_users').insert({ merchant_id: m.data.id, auth_user_id: created.data.user.id, email: b.ownerEmail, name: b.ownerName ?? null, role: 'owner', is_active: true });
    return reply.send({ merchantId: m.data.id, userId: created.data.user.id });
  });

  // ── Dashboard ──
  app.get('/api/v1/admin/dashboard', async (req, reply) => {
    const mid = req.merchantCtx!.merchantId;
    const since = startOfTodayKarachi(); // "today" is the merchant's day, not UTC's (P5)
    const [ordersToday, pending, recent, activeChats, toPrepare, toDispatch, chatsWaiting, qPayments, qChats, qFulfil] = await Promise.all([
      db.from('orders').select('total', { count: 'exact' }).eq('merchant_id', mid).gte('created_at', since).not('order_number', 'is', null),
      db.from('orders').select('id', { count: 'exact', head: true }).eq('merchant_id', mid).eq('status', 'awaiting_payment').eq('payment_status', 'claimed'), // cancelled since: nothing to check
      db.from('orders').select('id, order_number, status, payment_method, payment_status, total, delivery_name, created_at').eq('merchant_id', mid).not('order_number', 'is', null).order('created_at', { ascending: false }).limit(10),
      db.from('conversations').select('id', { count: 'exact', head: true }).eq('merchant_id', mid).eq('status', 'bot_active'),
      // P4 "to do" counts: placed and paid-or-COD orders nobody has started on, and prepared ones not yet sent.
      db.from('orders').select('id', { count: 'exact', head: true }).eq('merchant_id', mid).in('status', ['confirmed', 'paid']),
      db.from('orders').select('id', { count: 'exact', head: true }).eq('merchant_id', mid).eq('status', 'preparing'),
      // Taken-over chats with unread messages: the queue below shows only five, the heading needs them all.
      db.from('conversations').select('id', { count: 'exact', head: true }).eq('merchant_id', mid).eq('status', 'human_takeover').gt('unread_count', 0),
      // The "needs you" queue (UI pass 2): the oldest five of each, so the merchant clears what has waited longest.
      db.from('orders').select('id, order_number, total, delivery_name, created_at').eq('merchant_id', mid).eq('status', 'awaiting_payment').eq('payment_status', 'claimed').order('created_at', { ascending: true }).limit(5),
      db.from('conversations').select('id, last_message_at, unread_count, customers(name, wa_id)').eq('merchant_id', mid).eq('status', 'human_takeover').gt('unread_count', 0).order('last_message_at', { ascending: true }).limit(5),
      db.from('orders').select('id, order_number, status, total, delivery_name, created_at').eq('merchant_id', mid).in('status', ['confirmed', 'paid', 'preparing']).order('created_at', { ascending: true }).limit(5),
    ]);
    return reply.send({
      queue: { payments: qPayments.data ?? [], chats: qChats.data ?? [], fulfil: qFulfil.data ?? [] },
      ordersToday: ordersToday.count ?? 0,
      revenueToday: (ordersToday.data ?? []).reduce((s, o) => s + (o.total ?? 0), 0),
      pendingPayments: pending.count ?? 0,
      activeChats: activeChats.count ?? 0,
      toPrepare: toPrepare.count ?? 0,
      toDispatch: toDispatch.count ?? 0,
      chatsWaiting: chatsWaiting.count ?? 0,
      recentOrders: recent.data ?? [],
    });
  });

  // ── Orders ──
  app.get('/api/v1/admin/orders', async (req, reply) => {
    const mid = req.merchantCtx!.merchantId;
    const { status, payment } = req.query as { status?: string; payment?: string };
    let q = db.from('orders').select('id, order_number, status, payment_method, payment_status, total, delivery_name, delivery_area, created_at, conversations(channel, site)').eq('merchant_id', mid).not('order_number', 'is', null).order('created_at', { ascending: false }).limit(100); // drafts were never placed
    if (status) q = q.eq('status', status);
    if (payment) q = q.eq('payment_status', payment);
    const { data, error } = await q;
    if (error) return reply.code(500).send({ error: { code: 'DB', message: error.message } });
    return reply.send({ orders: data });
  });

  app.get('/api/v1/admin/orders/:id', async (req, reply) => {
    const mid = req.merchantCtx!.merchantId;
    const { id } = req.params as { id: string };
    const order = await db.from('orders').select('*').eq('id', id).eq('merchant_id', mid).maybeSingle();
    if (!order.data) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'order not found' } });
    // Together, not one after another: each is a trip of 0.1 s to the database.
    const [items, payment, claims, history, conv] = await Promise.all([
      db.from('order_items').select('name_snapshot, quantity, unit_price, discount, line_total').eq('order_id', id),
      db.from('payments').select('method, amount, status, screenshot_url, claimed_at, verified_at').eq('order_id', id).maybeSingle(),
      db.from('payment_claims').select('status, amount, rejection_reason, claimed_at').eq('order_id', id).order('created_at', { ascending: false }),
      // P4: the stage history drives the stepper on the order page.
      db.from('order_status_history').select('from_status, to_status, changed_by, note, created_at').eq('order_id', id).order('created_at', { ascending: true }),
      // M4: the buyer's 24-hour window decides whether a confirmation is free (free-form) or a paid template.
      order.data.conversation_id ? db.from('conversations').select('window_expires_at, channel, site').eq('id', order.data.conversation_id).maybeSingle() : null,
    ]);
    return reply.send({
      order: order.data,
      items: items.data ?? [],
      payment: payment.data,
      claims: claims.data ?? [],
      history: history.data ?? [],
      windowExpiresAt: conv?.data?.window_expires_at ?? null,
      website: conv?.data?.channel === 'website', // no window there: the buyer reads it in the chat box
      site: conv?.data?.site ?? null,
      pendingBuyerNotice: order.data.pending_buyer_notice ?? null,
      noticePricePaisa: loadConfig().META_UTILITY_RATE_PAISA,
    });
  });

  app.get('/api/v1/admin/orders/:id/screenshot', async (req, reply) => {
    const mid = req.merchantCtx!.merchantId;
    const { id } = req.params as { id: string };
    const pay = await db.from('payments').select('screenshot_url').eq('order_id', id).eq('merchant_id', mid).maybeSingle();
    const key = pay.data?.screenshot_url;
    if (!key || key.startsWith('media:')) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'no stored screenshot' } });
    return reply.send({ url: await signedScreenshotUrl(db, key) });
  });

  // Verify/reject and cancel are owner/manager only; staff may mark COD collected and set stages (SRS P4, spec 09 §2.3).
  const orderAction =
    (managersOnly: boolean, act: (a: Actor, id: string, body: { reason?: string }) => Promise<ActionResult>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      const c = req.merchantCtx!;
      if (managersOnly && !isManager(c)) return forbid(reply);
      const r = await act({ merchantId: c.merchantId, memberId: c.memberId }, (req.params as { id: string }).id, (req.body ?? {}) as { reason?: string });
      if (r.ok) return reply.send(r);
      return reply.code(r.status).send({ error: { code: r.status === 404 ? 'NOT_FOUND' : 'CONFLICT', message: r.message } });
    };
  // The buyer reads a reason word for word, so none is made up here: empty stays empty.
  const reason = (b: { reason?: string }) => (typeof b.reason === 'string' ? b.reason.trim().slice(0, 200) : '');
  app.post('/api/v1/admin/orders/:id/payment/verify', orderAction(true, (a, id) => verifyPayment(db, a, id)));
  app.post('/api/v1/admin/orders/:id/payment/reject', orderAction(true, (a, id, b) => rejectPayment(db, a, id, reason(b))));
  app.post('/api/v1/admin/orders/:id/payment/cod-collected', orderAction(false, (a, id) => markCodCollected(db, a, id)));
  app.post('/api/v1/admin/orders/:id/cancel', orderAction(true, (a, id, b) => cancelOrder(db, a, id, reason(b))));

  // ── Inbox / Conversations ──
  /** The newest 50, or `?limit=` up to 500 for "Show older chats". `?channel=whatsapp|website` gives one inbox, with how many chats wait unread in each: visitors of a busy website must not push the WhatsApp buyers off the list. */
  app.get('/api/v1/admin/conversations', async (req, reply) => {
    const mid = req.merchantCtx!.merchantId;
    const { channel, limit } = req.query as { channel?: string; limit?: string };
    const newest = Math.min(500, Math.max(50, Math.floor(Number(limit)) || 50));
    const one = channel === 'whatsapp' || channel === 'website' ? channel : null;
    let q = db.from('conversations').select('id, status, current_state, last_message_at, unread_count, channel, site, customers(name, wa_id, wa_opt_in_status, is_blocked)').eq('merchant_id', mid).neq('status', 'closed');
    if (one) q = q.eq('channel', one);
    const unread = (c: string) => db.from('conversations').select('id', { count: 'exact', head: true }).eq('merchant_id', mid).eq('channel', c).neq('status', 'closed').gt('unread_count', 0);
    const [list, whatsapp, website] = await Promise.all([
      q.order('last_message_at', { ascending: false, nullsFirst: false }).limit(newest),
      one ? unread('whatsapp') : null,
      one ? unread('website') : null,
    ]);
    return reply.send({ conversations: list.data ?? [], ...(one ? { unread: { whatsapp: whatsapp?.count ?? 0, website: website?.count ?? 0 } } : {}) });
  });

  app.get('/api/v1/admin/conversations/:id', async (req, reply) => {
    const mid = req.merchantCtx!.merchantId;
    const { id } = req.params as { id: string };
    const convo = await db.from('conversations').select('id, status, current_state, window_expires_at, channel, site, customers(id, name, wa_id, wa_opt_in_status, wa_opt_in_at, is_blocked)').eq('id', id).eq('merchant_id', mid).maybeSingle();
    if (!convo.data) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'conversation not found' } });
    // P8: the NEWEST 200, returned oldest-first for the chat view (a long chat used to show its first 200 and nothing since).
    const messages = await db.from('messages').select('direction, sender, type, body, status, created_at').eq('conversation_id', id).order('created_at', { ascending: false }).limit(200);
    await db.from('conversations').update({ unread_count: 0 }).eq('id', id);
    return reply.send({ conversation: convo.data, messages: (messages.data ?? []).reverse() });
  });

  app.post('/api/v1/admin/conversations/:id/takeover', async (req, reply) => {
    const { id } = req.params as { id: string };
    const c = await db.from('conversations').select('current_state, context, merchant_id').eq('id', id).single();
    if (c.data?.merchant_id !== req.merchantCtx!.merchantId) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'not found' } });
    const context = (c.data?.context ?? {}) as Record<string, unknown>;
    if (c.data?.current_state !== 'handoff') context.resume_state = c.data?.current_state;
    await db.from('conversations').update({ status: 'human_takeover', current_state: 'handoff', context }).eq('id', id);
    return reply.send({ ok: true });
  });

  app.post('/api/v1/admin/conversations/:id/release', async (req, reply) => {
    const { id } = req.params as { id: string };
    const c = await db.from('conversations').select('context, merchant_id').eq('id', id).single();
    if (c.data?.merchant_id !== req.merchantCtx!.merchantId) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'not found' } });
    const context = (c.data?.context ?? {}) as Record<string, unknown>;
    // A chat handed back is the bot's to answer, so it never resumes at `greeting`: on a number that
    // is also on the WhatsApp Business app that state means "a new contact, answer only about buying",
    // and a buyer the merchant served by hand would be met with silence.
    const saved = context.resume_state as string | undefined;
    const resume = saved && saved !== 'greeting' ? saved : 'browsing';
    delete context.resume_state;
    // What the bot had asked before the merchant took over is old: a "haan" to the merchant's own offer must not place the order at the bot's price. It reads the order back again.
    delete context.confirm;
    context.releasedAt = new Date().toISOString(); // a website visitor's answers of the day are counted from here
    await db.from('conversations').update({ status: 'bot_active', current_state: resume, context }).eq('id', id);
    return reply.send({ ok: true });
  });

  app.post('/api/v1/admin/conversations/:id/send', async (req, reply) => {
    const mid = req.merchantCtx!.merchantId;
    const { id } = req.params as { id: string };
    const text = (req.body as { text?: string })?.text?.trim();
    if (!text) return reply.code(400).send({ error: { code: 'BAD', message: 'text required' } });
    const convo = await db.from('conversations').select('whatsapp_number_id, merchant_id, window_expires_at, site, customers(wa_id)').eq('id', id).single();
    if (convo.data?.merchant_id !== mid) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'not found' } });
    const waId = (convo.data?.customers as { wa_id?: string } | null)?.wa_id;
    const website = !!waId && isWebVisitor(waId); // no WhatsApp number and no 24-hour window: it shows in the chat box
    // WhatsApp refuses free-form messages 24h after the buyer's last one — say so instead of failing silently.
    if (!website && convo.data.window_expires_at && new Date(convo.data.window_expires_at).getTime() <= Date.now()) {
      return reply.code(409).send({ error: { code: 'WINDOW_CLOSED', message: 'The buyer last messaged over 24 hours ago, so WhatsApp blocks replies until they message again. Call them instead.' } });
    }
    if (website && !(await canRead(db, mid, convo.data.site))) {
      return reply.code(409).send({ error: { code: 'WEBSITE_OFF', message: `The chat on that website is off, so the customer would not see your reply. ${openFor(await websiteAccess(db), mid) ? 'Turn it on in Settings, or call them.' : 'If they gave a phone number, call them.'}` } });
    }
    const num = convo.data?.whatsapp_number_id ? await db.from('whatsapp_numbers').select('phone_number_id').eq('id', convo.data.whatsapp_number_id).single() : { data: null };
    const phoneNumberId = website ? 'website' : num.data?.phone_number_id ?? (await db.from('whatsapp_numbers').select('phone_number_id').eq('merchant_id', mid).limit(1).maybeSingle()).data?.phone_number_id;
    if (!waId || !phoneNumberId) return reply.code(400).send({ error: { code: 'NO_CHANNEL', message: 'cannot reach customer' } });
    const sent = await sendText(phoneNumberId, waId, text);
    const saved = await db.from('messages').insert({ conversation_id: id, merchant_id: mid, direction: 'outbound', sender: 'agent', type: 'text', body: text, wa_message_id: sent.waMessageId, status: sent.waMessageId ? 'sent' : 'queued' });
    if (saved.error && website) return reply.code(500).send({ error: { code: 'DB', message: 'Your reply was not saved, so the customer did not get it. Send it again.' } });
    await db.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', id);
    return reply.send({ ok: true, delivered: !!sent.waMessageId });
  });

  // ── Notifications (new orders, payment claims, handoffs, failed buyer messages) ──
  app.get('/api/v1/admin/notifications', async (req, reply) => {
    const mid = req.merchantCtx!.merchantId;
    const unread = await db.from('notifications').select('id', { count: 'exact', head: true }).eq('merchant_id', mid).is('read_at', null);
    if ((req.query as { count?: string }).count) return reply.send({ unread: unread.count ?? 0 }); // cheap poll for the nav badge
    const { data } = await db.from('notifications').select('id, type, title, body, data, read_at, created_at').eq('merchant_id', mid).order('created_at', { ascending: false }).limit(50);
    return reply.send({ unread: unread.count ?? 0, notifications: data ?? [] });
  });
  app.post('/api/v1/admin/notifications/read', async (req, reply) => {
    await db.from('notifications').update({ read_at: new Date().toISOString() }).eq('merchant_id', req.merchantCtx!.merchantId).is('read_at', null);
    return reply.send({ ok: true });
  });

  // ── Catalog ──
  app.get('/api/v1/admin/products', async (req, reply) => {
    const mid = req.merchantCtx!.merchantId;
    const cols = isManager(req.merchantCtx!) ? 'id, sku, name, description, price, cost, stock, track_stock, is_active, negotiable, max_discount_pct, min_price, images' : 'id, sku, name, description, price, stock, track_stock, is_active, negotiable, max_discount_pct, min_price, images';
    const { data } = await db.from('products').select(cols as '*').eq('merchant_id', mid).is('deleted_at', null).order('created_at', { ascending: true });
    const cfg2 = loadConfig();
    const products = (data ?? []).map((p: Record<string, unknown>) => ({
      ...p,
      thumbnailUrl: productImageUrl(cfg2.SUPABASE_URL, (p.images as string[] | null)?.[0]),
    }));
    return reply.send({ products });
  });

  app.get('/api/v1/admin/products/:id', async (req, reply) => {
    const mid = req.merchantCtx!.merchantId;
    const { id } = req.params as { id: string };
    const cols = isManager(req.merchantCtx!) ? '*' : 'id, sku, name, description, price, stock, track_stock, is_active, negotiable, max_discount_pct, min_price, images, attributes, created_at';
    const { data } = await db.from('products').select(cols as '*').eq('id', id).eq('merchant_id', mid).is('deleted_at', null).maybeSingle();
    if (!data) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'product not found' } });
    const cfg2 = loadConfig();
    const p = data as Record<string, unknown>;
    const imageUrls = ((p.images as string[] | null) ?? []).map((ref) => ({ ref, url: productImageUrl(cfg2.SUPABASE_URL, ref) }));
    return reply.send({ product: p, imageUrls });
  });

  // Upload a product image (base64 JSON — route-level body limit raised for photos).
  app.post('/api/v1/admin/products/:id/images', { bodyLimit: 8 * 1024 * 1024 }, async (req, reply) => {
    if (!isManager(req.merchantCtx!)) return forbid(reply);
    const mid = req.merchantCtx!.merchantId;
    const { id } = req.params as { id: string };
    const b = req.body as { dataBase64?: string; contentType?: string };
    const ext = b.contentType ? IMAGE_TYPES[b.contentType] : undefined;
    if (!b.dataBase64 || !ext) {
      return reply.code(400).send({ error: { code: 'BAD', message: 'dataBase64 and a png, jpeg or webp contentType required' } });
    }
    const prod = await db.from('products').select('id, images').eq('id', id).eq('merchant_id', mid).maybeSingle();
    if (!prod.data) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'product not found' } });
    const buf = Buffer.from(b.dataBase64, 'base64');
    if (buf.length > MAX_IMAGE_BYTES) return reply.code(400).send({ error: { code: 'TOO_BIG', message: 'image over 5MB' } });
    const key = `${mid}/${id}/${crypto.randomUUID()}.${ext}`;
    const cfg2 = loadConfig();
    const up = await db.storage.from(cfg2.STORAGE_BUCKET_PRODUCT_IMAGES).upload(key, buf, { contentType: b.contentType, upsert: false });
    if (up.error) return reply.code(500).send({ error: { code: 'STORAGE', message: up.error.message } });
    const images = [...(((prod.data.images as string[] | null) ?? [])), key];
    const { error } = await db.from('products').update({ images }).eq('id', id).eq('merchant_id', mid);
    if (error) return reply.code(400).send({ error: { code: 'DB', message: error.message } });
    return reply.send({ ref: key, url: productImageUrl(cfg2.SUPABASE_URL, key), images });
  });

  app.delete('/api/v1/admin/products/:id/images', async (req, reply) => {
    if (!isManager(req.merchantCtx!)) return forbid(reply);
    const mid = req.merchantCtx!.merchantId;
    const { id } = req.params as { id: string };
    const { ref } = (req.body ?? {}) as { ref?: string };
    if (!ref) return reply.code(400).send({ error: { code: 'BAD', message: 'ref required' } });
    const prod = await db.from('products').select('images').eq('id', id).eq('merchant_id', mid).maybeSingle();
    const current = (prod.data?.images as string[] | null) ?? [];
    // Only a ref this product actually holds — never an arbitrary (e.g. another tenant's) storage path.
    if (!current.includes(ref)) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'image not found' } });
    const images = current.filter((r) => r !== ref);
    await db.from('products').update({ images }).eq('id', id).eq('merchant_id', mid);
    // Our uploads are keyed "<merchantId>/…"; Shopify URLs are just unlinked. Best-effort.
    if (ref.startsWith(`${mid}/`)) await db.storage.from(loadConfig().STORAGE_BUCKET_PRODUCT_IMAGES).remove([ref]);
    return reply.send({ ok: true, images });
  });

  // Draft a Roman-Urdu description from the product's first photo (Gemini vision).
  app.post('/api/v1/admin/products/:id/describe', async (req, reply) => {
    if (!isManager(req.merchantCtx!)) return forbid(reply);
    const mid = req.merchantCtx!.merchantId;
    const { id } = req.params as { id: string };
    const prod = await db.from('products').select('id, name, images').eq('id', id).eq('merchant_id', mid).maybeSingle();
    if (!prod.data) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'product not found' } });
    const cfg2 = loadConfig();
    const url = productImageUrl(cfg2.SUPABASE_URL, (prod.data.images as string[] | null)?.[0]);
    if (!url) return reply.code(400).send({ error: { code: 'NO_IMAGE', message: 'upload a photo first' } });
    if (!isTrustedImageUrl(url, cfg2.SUPABASE_URL)) {
      return reply.code(400).send({ error: { code: 'IMAGE_HOST', message: 'AI description needs a photo uploaded here or hosted on Shopify' } });
    }
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok || Number(res.headers.get('content-length')) > MAX_IMAGE_BYTES) {
        return reply.code(502).send({ error: { code: 'FETCH', message: 'could not read image' } });
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_IMAGE_BYTES) return reply.code(502).send({ error: { code: 'FETCH', message: 'image too large' } });
      const mime = res.headers.get('content-type') ?? 'image/jpeg';
      const description = await getLlmClient().describeImage(buf, mime, prod.data.name as string);
      if (!description) return reply.code(503).send({ error: { code: 'LLM', message: 'AI unavailable — try again' } });
      return reply.send({ description });
    } catch (e) {
      return reply.code(502).send({ error: { code: 'DESCRIBE', message: (e as Error).message } });
    }
  });

  app.post('/api/v1/admin/products', async (req, reply) => {
    if (!isManager(req.merchantCtx!)) return forbid(reply);
    const mid = req.merchantCtx!.merchantId;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const bad = invalidProductField({ name: undefined, price: undefined, ...b }); // name + price required
    if (bad) return reply.code(400).send(badField(bad));
    const { data, error } = await db.from('products').insert({ merchant_id: mid, name: b.name, description: b.description ?? null, price: b.price, cost: b.cost ?? null, stock: b.stock ?? null, track_stock: b.track_stock ?? false, is_active: b.is_active ?? true, negotiable: b.negotiable ?? false, max_discount_pct: b.max_discount_pct ?? null, min_price: b.min_price ?? null, sku: b.sku ?? null }).select('id').single();
    if (error) return reply.code(400).send({ error: { code: 'DB', message: error.message } });
    return reply.send({ id: data.id });
  });

  app.patch('/api/v1/admin/products/:id', async (req, reply) => {
    if (!isManager(req.merchantCtx!)) return forbid(reply);
    const mid = req.merchantCtx!.merchantId;
    const { id } = req.params as { id: string };
    const b = (req.body ?? {}) as Record<string, unknown>;
    const allowed = ['name', 'description', 'price', 'cost', 'stock', 'track_stock', 'is_active', 'negotiable', 'max_discount_pct', 'min_price', 'sku', 'attributes'];
    const patch = Object.fromEntries(allowed.filter((k) => k in b).map((k) => [k, b[k]]));
    const bad = invalidProductField(patch);
    if (bad) return reply.code(400).send(badField(bad));
    const { error } = await db.from('products').update(patch).eq('id', id).eq('merchant_id', mid);
    if (error) return reply.code(400).send({ error: { code: 'DB', message: error.message } });
    return reply.send({ ok: true });
  });

  app.post('/api/v1/admin/products/import', { bodyLimit: 16 * 1024 * 1024 }, async (req, reply) => {
    if (!isManager(req.merchantCtx!)) return forbid(reply);
    const mid = req.merchantCtx!.merchantId;
    const csv = (req.body as { csv?: string })?.csv;
    if (!csv) return reply.code(400).send({ error: { code: 'BAD', message: 'csv required' } });
    const rows = parseCsv(csv);

    // P8 (FR-P8.6): a re-import never un-hides a product, never overwrites portal photos, never duplicates a no-SKU row.
    const existing = await loadExisting(db, mid);

    // Shopify product export? Map variants/images/options.
    if (isShopifyCsv(rows)) {
      const mapped = mapShopifyRows(rows);
      const errors: string[] = [];
      let imported = 0;
      for (const p of mapped) {
        const row = { name: p.name, description: p.description, price: p.price, stock: p.stock, track_stock: p.stock != null, sku: p.sku, images: p.images, attributes: p.attributes };
        const err = await importRow(db, mid, existing, row, { shopify: true });
        if (err) errors.push(`${p.name}: ${err}`); else imported++;
      }
      return reply.send({ imported, errors, total: mapped.length, source: 'shopify' });
    }

    const errors: string[] = [];
    let imported = 0;
    const truthy = (v: string) => ['1', 'true', 'yes', 'y', 'haan'].includes(v.toLowerCase());
    for (const [i, r] of rows.entries()) {
      const name = r.name || r.product || r.title;
      const price = parsePaisa(r.price);
      if (!name || price == null) { errors.push(`Row ${i + 2}: name and a price above 0 are required`); continue; }
      // Only columns present in the file are written, so re-importing a price list never
      // wipes floors, stock or the negotiable flag that were set in the portal.
      const row: Record<string, unknown> = { name, price };
      if ('description' in r) row.description = r.description || null;
      if ('stock' in r) Object.assign(row, { stock: r.stock ? Number(r.stock) : null, track_stock: !!r.stock });
      if ('negotiable' in r) row.negotiable = truthy(r.negotiable!);
      if ('max_discount_pct' in r) row.max_discount_pct = r.max_discount_pct ? Number(r.max_discount_pct) : null;
      if ('min_price' in r) row.min_price = r.min_price ? parsePaisa(r.min_price) ?? Number.NaN : null; // unreadable → rejected below
      if ('sku' in r) row.sku = r.sku || null;
      const err = await importRow(db, mid, existing, row);
      if (err) errors.push(`Row ${i + 2}: ${err}`); else imported++;
    }
    return reply.send({ imported, errors, total: rows.length });
  });

  app.post('/api/v1/admin/products/catalog-sync', async (req, reply) => {
    if (!isManager(req.merchantCtx!)) return forbid(reply);
    const mid = req.merchantCtx!.merchantId;
    const wabaRow = await db.from('whatsapp_numbers').select('waba_id, phone_number_id').eq('merchant_id', mid).limit(1).maybeSingle();
    const waba = wabaRow.data?.waba_id;
    // The merchant's own credentials (M1): the catalog belongs to their WABA, not the platform's.
    const token = wabaRow.data?.phone_number_id ? await tokenForNumber(db, wabaRow.data.phone_number_id) : null;
    if (!token || !waba) return reply.code(400).send({ error: { code: 'NO_WABA', message: 'WhatsApp/WABA not connected' } });
    // Token in a header, never the URL (URLs end up in proxy and error logs).
    const graph = async <T>(path: string): Promise<T> =>
      (await fetch(graphUrl(path, token), { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) })).json() as Promise<T>;
    try {
      const cats = await graph<{ data?: { id: string }[]; error?: { message: string } }>(`${waba}/product_catalogs`);
      const catalogId = cats.data?.[0]?.id;
      if (!catalogId) return reply.send({ synced: 0, message: cats.error?.message || 'No Meta catalog connected to this WhatsApp account.' });
      type MetaProduct = { retailer_id: string; name: string; price?: string; description?: string };
      const prods: MetaProduct[] = [];
      let after = '';
      for (let page = 0; page < 50; page++) { // up to 10,000 products
        const res = await graph<{ data?: MetaProduct[]; paging?: { next?: string; cursors?: { after?: string } } }>(
          `${catalogId}/products?fields=retailer_id,name,price,description&limit=200${after ? `&after=${encodeURIComponent(after)}` : ''}`
        );
        prods.push(...(res.data ?? []));
        after = res.paging?.next ? res.paging.cursors?.after ?? '' : '';
        if (!after) break;
      }
      let synced = 0;
      let skipped = 0;
      for (const p of prods) {
        // Meta formats prices ("Rs1,500.00"); an unreadable one is skipped, never sold as Rs 0.
        const price = parsePaisa(p.price);
        if (price == null) { skipped++; continue; }
        // No is_active here: new rows default to active, and one the merchant switched off stays off.
        const { error } = await db.from('products').upsert({ merchant_id: mid, external_ref: p.retailer_id, name: p.name, description: p.description ?? null, price }, { onConflict: 'merchant_id,external_ref' });
        if (!error) synced++;
      }
      const s = (await db.from('merchants').select('settings').eq('id', mid).single()).data?.settings;
      await db.from('merchants').update({ settings: { ...s, metaCatalog: { catalogId, connected: true, lastSyncedAt: new Date().toISOString() } } }).eq('id', mid);
      return reply.send({ synced, skipped, catalogId });
    } catch (e) {
      return reply.code(502).send({ error: { code: 'META', message: (e as Error).message } });
    }
  });

  // ── Settings ──
  app.get('/api/v1/admin/settings', async (req, reply) => {
    const mid = req.merchantCtx!.merchantId;
    // The profile columns feed onboarding step 1 (P2); email is read-only (it is the login).
    const m = await db.from('merchants').select('business_name, owner_name, email, phone, address, category, business_hours, logo_url, negotiation_defaults, settings, bot_persona').eq('id', mid).single();
    // Staff get no bank-account access at all, not even to read (docs/spec/09 §2.3).
    const banks = isManager(req.merchantCtx!) ? await db.from('bank_accounts').select('id, bank_name, account_title, account_number, iban, is_default, is_active').eq('merchant_id', mid) : null;
    const zones = await db.from('delivery_zones').select('id, area_name, city, charge, is_serviceable, eta_text').eq('merchant_id', mid);
    // FR-P2.6: the settings page shows why the bot toggle is disabled.
    const readiness = await computeReadiness(db, mid);
    return reply.send({ ...m.data, bankAccounts: banks?.data ?? [], deliveryZones: zones.data ?? [], readiness });
  });

  app.patch('/api/v1/admin/settings', oneSaveAtATime(async (req: FastifyRequest, reply: FastifyReply) => {
    if (!isManager(req.merchantCtx!)) return forbid(reply);
    const mid = req.merchantCtx!.merchantId;
    const b = (req.body ?? {}) as { businessName?: string; negotiationDefaults?: Record<string, unknown>; settings?: Record<string, unknown>; botPersona?: Record<string, unknown> };
    const bad = (b.negotiationDefaults && invalidNegotiationField(b.negotiationDefaults)) || (b.settings && invalidSettingsField(b.settings)) || (b.botPersona && invalidPersonaField(b.botPersona));
    if (bad) return reply.code(400).send(badField(bad));
    const cur = await db.from('merchants').select('negotiation_defaults, settings, bot_persona').eq('id', mid).single();
    // FR-P2.2: the bot cannot be switched on until every readiness check passes, whatever the client sends.
    // Readiness is read from the stored row, so a request that also changes other settings could switch
    // the bot on past a check it breaks (review P2-9): switching on is a request of its own.
    if (b.settings?.botEnabled === true) {
      const READ_BY_CHECKS = ['codEnabled', 'deliveryConfigured', 'attestations'];
      if (Object.keys(b.settings).some((k) => READ_BY_CHECKS.includes(k)) || b.botPersona || b.businessName) return reply.code(400).send({ error: { code: 'BAD', message: 'switch the bot on in a request of its own' } });
      const r = await computeReadiness(db, mid);
      if (!r.ready) return reply.code(409).send({ error: { code: 'not_ready', message: 'Finish setting up before going live', failing: r.failing, steps: r.steps } });
    }
    // Review P2-2: a live shop must keep at least one way to pay, or every buyer is handed off at checkout.
    if (b.settings?.codEnabled === false && codOn(cur.data?.settings) && (cur.data?.settings as { botEnabled?: boolean } | null)?.botEnabled !== false) {
      const bank = await db.from('bank_accounts').select('id').eq('merchant_id', mid).eq('is_active', true).limit(1).maybeSingle();
      if (!bank.data) return reply.code(409).send({ error: { code: 'last_payment_method', message: 'Add a bank account before turning cash on delivery off, or your buyers would have no way to pay' } });
    }
    const patch: Record<string, unknown> = {};
    if (b.businessName) patch.business_name = b.businessName;
    if (b.negotiationDefaults) patch.negotiation_defaults = { ...(cur.data?.negotiation_defaults ?? {}), ...b.negotiationDefaults };
    if (b.settings) patch.settings = { ...(cur.data?.settings ?? {}), ...b.settings };
    if (b.botPersona) patch.bot_persona = { ...(cur.data?.bot_persona ?? {}), ...b.botPersona };
    const { error } = await db.from('merchants').update(patch).eq('id', mid);
    if (error) return reply.code(400).send({ error: { code: 'DB', message: error.message } });
    forgetShops(); // the bot switched off is off on the website at once
    return reply.send({ ok: true });
  }));

  // ── Bank accounts (owner/manager only) ──
  app.post('/api/v1/admin/bank-accounts', async (req, reply) => {
    if (!isManager(req.merchantCtx!)) return forbid(reply);
    const mid = req.merchantCtx!.merchantId;
    const b = req.body as Record<string, unknown>;
    const { data, error } = await db.from('bank_accounts').insert({ merchant_id: mid, bank_name: b.bank_name, account_title: b.account_title, account_number: b.account_number, iban: b.iban ?? null, is_default: b.is_default ?? false, is_active: true }).select('id').single();
    if (error) return reply.code(400).send({ error: { code: 'DB', message: error.message } });
    return reply.send({ id: data.id });
  });
  app.delete('/api/v1/admin/bank-accounts/:id', async (req, reply) => {
    if (!isManager(req.merchantCtx!)) return forbid(reply);
    const mid = req.merchantCtx!.merchantId;
    const { id } = req.params as { id: string };
    // Review P2-2: the last account of a live shop with COD off would leave buyers no way to pay.
    const [m, others] = await Promise.all([
      db.from('merchants').select('settings').eq('id', mid).maybeSingle(),
      db.from('bank_accounts').select('id').eq('merchant_id', mid).eq('is_active', true).neq('id', id).limit(1).maybeSingle(),
    ]);
    const s = (m.data?.settings ?? {}) as { botEnabled?: boolean };
    if (!others.data && !codOn(s) && s.botEnabled !== false) {
      return reply.code(409).send({ error: { code: 'last_payment_method', message: 'Turn cash on delivery on before removing your last bank account, or your buyers would have no way to pay' } });
    }
    await db.from('bank_accounts').delete().eq('id', id).eq('merchant_id', mid);
    return reply.send({ ok: true });
  });
}
