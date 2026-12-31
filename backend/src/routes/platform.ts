import type { FastifyInstance } from 'fastify';
import { getServiceClient } from '../lib/supabase';
import { forgetLogins, requirePlatformAdmin } from '../lib/auth';
import { forgetShops, openFor, websiteAccess } from '../web-chat/access';
import { periodMonth } from '../lib/usage';
import { notify } from '../lib/notify';
import { conversationsThisMonth, getSubscription, isPlan, markInvoicePaid, planPricePaisa } from '../lib/billing';
import { sellingStatus } from '../lib/selling';
import { PLANS } from '@app/shared';

/**
 * /api/v1/platform/* — the platform owner's console (SRS-Fazal M6). Every shop, its connection,
 * and a suspend switch. Guarded by requirePlatformAdmin(): a JWT in `platform_admins` (with or
 * without a shop of their own) or the pilot ADMIN_API_TOKEN. No impersonation: the console reads
 * summaries (and, since U1, everything inside a shop through routes/platform-shops.ts), it never
 * acts inside a shop.
 */

const MAX_REASON = 300;

export async function platformRoutes(app: FastifyInstance): Promise<void> {
  const db = getServiceClient();
  app.addHook('preHandler', requirePlatformAdmin);

  app.get('/api/v1/platform/me', async (req, reply) => {
    const p = req.platformCtx!;
    return reply.send({ isPlatformAdmin: true, email: p.email, via: p.via, merchantId: req.merchantCtx?.merchantId ?? null });
  });

  app.get('/api/v1/platform/merchants', async (req, reply) => {
    const q = String((req.query as { q?: string } | undefined)?.q ?? '').trim().toLowerCase();
    const month = periodMonth();
    const monthStart = new Date(`${month}-01T00:00:00+05:00`).toISOString();
    const { data: merchants } = await db
      .from('merchants')
      .select('id, business_name, email, phone, status, plan, created_at, settings')
      .order('created_at', { ascending: false })
      .limit(100);
    const rows = (merchants ?? []).filter((m) => !q || `${m.business_name ?? ''} ${m.email ?? ''} ${m.phone ?? ''}`.toLowerCase().includes(q));
    const access = await websiteAccess(db);
    // A few small queries per shop; the console lists at most 100 shops and is opened by one person.
    const out = await Promise.all(rows.map(async (m) => {
      const [num, owner, conv, orders, usage, sub, convs, due] = await Promise.all([
        db.from('whatsapp_numbers').select('status, phone_e164, quality_rating, flag_reason').eq('merchant_id', m.id).neq('status', 'disconnected').order('created_at', { ascending: false }).limit(1).maybeSingle(),
        db.from('merchant_users').select('email').eq('merchant_id', m.id).eq('role', 'owner').limit(1).maybeSingle(),
        db.from('conversations').select('last_message_at').eq('merchant_id', m.id).order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
        db.from('orders').select('id', { count: 'exact', head: true }).eq('merchant_id', m.id).not('order_number', 'is', null).gte('created_at', monthStart),
        db.from('message_usage').select('outbound_count').eq('merchant_id', m.id).eq('period_month', month),
        // Console triage (2026-10-14): one shop's whole state in its own row.
        getSubscription(db, m.id),
        conversationsThisMonth(db, m.id),
        db.from('invoices').select('id, plan, period_start, period_end, amount_paisa, reference, claimed_at, website_messages').eq('merchant_id', m.id).eq('status', 'due').order('website_messages', { ascending: true, nullsFirst: true }).order('created_at', { ascending: true }).limit(1).maybeSingle(), // the plan's own before a message pack
      ]);
      const connection = num.data ? { status: num.data.status as string, phone: num.data.phone_e164, quality: num.data.quality_rating, flagReason: num.data.flag_reason } : { status: 'none' };
      const suspension = (m.settings as { suspension?: { reason?: string; at?: string } } | null)?.suspension ?? null;
      return {
        id: m.id,
        businessName: m.business_name,
        ownerEmail: owner.data?.email ?? m.email ?? null,
        phone: m.phone ?? null,
        status: m.status,
        plan: m.plan,
        createdAt: m.created_at,
        connection,
        selling: sellingStatus({ merchant: m, subscription: sub, conversationsThisMonth: convs, connection, website: openFor(access, m.id as string) && (m.settings as { websiteChat?: { enabled?: unknown } } | null)?.websiteChat?.enabled === true }),
        subscription: sub ? { status: sub.status, plan: sub.plan, requestedPlan: sub.requested_plan, trialEndsAt: sub.trial_ends_at, currentPeriodEnd: sub.current_period_end } : null,
        dueInvoice: due.data ? { id: due.data.id, plan: due.data.plan, periodStart: due.data.period_start, periodEnd: due.data.period_end, amountPaisa: due.data.amount_paisa, reference: due.data.reference, claimedAt: due.data.claimed_at, websiteMessages: due.data.website_messages } : null,
        lastInboundAt: conv.data?.last_message_at ?? null,
        ordersThisMonth: orders.count ?? 0,
        outboundThisMonth: (usage.data ?? []).reduce((s, u) => s + (u.outbound_count ?? 0), 0),
        suspension,
      };
    }));
    return reply.send({ month, merchants: out, plans: (['pilot', 'basic', 'pro'] as const).map((p) => ({ id: p, label: PLANS[p].label, conversations: PLANS[p].conversations, pricePaisa: planPricePaisa(p) })) });
  });

  app.get('/api/v1/platform/merchants/:id/attempts', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { data } = await db
      .from('whatsapp_connect_attempts')
      .select('id, status, waba_id, phone_number_id, error_code, error_message, created_at, updated_at')
      .eq('merchant_id', id)
      .order('created_at', { ascending: false })
      .limit(10);
    return reply.send({ attempts: data ?? [] });
  });

  /** FR-M6.3/6.5 — suspend: the bot goes silent, the portal shows the reason, an audit row is written. */
  app.post('/api/v1/platform/merchants/:id/suspend', async (req, reply) => {
    const { id } = req.params as { id: string };
    const reason = String((req.body as { reason?: unknown } | undefined)?.reason ?? '').trim();
    if (!reason || reason.length > MAX_REASON) return reply.code(400).send({ error: { code: 'BAD', message: `reason is required (max ${MAX_REASON} characters)` } });
    const { data: m } = await db.from('merchants').select('id, settings, status').eq('id', id).maybeSingle();
    if (!m) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'merchant not found' } });
    if (m.status === 'suspended') return reply.code(409).send({ error: { code: 'ALREADY', message: 'already suspended' } });
    const at = new Date().toISOString();
    const by = req.platformCtx!.email ?? req.platformCtx!.via;
    await db.from('merchants').update({ status: 'suspended', settings: { ...(m.settings as object), suspension: { reason, at, by } } }).eq('id', id);
    forgetLogins();
    forgetShops();
    await db.from('audit_log').insert({ merchant_id: id, actor: 'platform', user_id: req.platformCtx!.authUserId, action: 'suspend', entity: 'merchant', entity_id: id, diff: { reason, by } });
    await notify(db, id, { type: 'system', title: 'Your shop has been suspended', body: `Reason: ${reason}. The bot is not replying and the portal is read-only. Contact support to resolve this.`, data: { action: 'suspended' } });
    return reply.send({ ok: true, status: 'suspended' });
  });

  // ── P7 (FR-P7.5): invoices and plan changes ──
  app.get('/api/v1/platform/invoices', async (_req, reply) => {
    const [invoices, requests] = await Promise.all([
      db.from('invoices').select('id, merchant_id, plan, period_start, period_end, amount_paisa, status, reference, claimed_at, website_messages, created_at, merchants(business_name)').eq('status', 'due').order('created_at', { ascending: true }).limit(200),
      db.from('subscriptions').select('id, merchant_id, plan, status, requested_plan, current_period_end, trial_ends_at, merchants(business_name)').not('requested_plan', 'is', null).limit(200),
    ]);
    const name = (r: { merchants?: { business_name?: string } | null }) => r.merchants?.business_name ?? null;
    return reply.send({
      invoices: (invoices.data ?? []).map((i) => ({ ...i, merchants: undefined, businessName: name(i as { merchants?: { business_name?: string } | null }) })),
      requests: (requests.data ?? []).map((s) => ({ ...s, merchants: undefined, businessName: name(s as { merchants?: { business_name?: string } | null }) })),
      // The inbox applies plan requests in place, so it needs the prices the dialog shows.
      plans: (['pilot', 'basic', 'pro'] as const).map((p) => ({ id: p, label: PLANS[p].label, conversations: PLANS[p].conversations, pricePaisa: planPricePaisa(p) })),
    });
  });

  app.post('/api/v1/platform/invoices/:id/paid', async (req, reply) => {
    const r = await markInvoicePaid(db, (req.params as { id: string }).id, req.platformCtx!.authUserId);
    if (r.ok) return reply.send(r);
    return reply.code(r.status).send({ error: { code: r.status === 404 ? 'NOT_FOUND' : 'CONFLICT', message: r.message } });
  });

  /** Change a shop's plan; the price applies from the next invoice. Clears any pending request. */
  app.post('/api/v1/platform/merchants/:id/plan', async (req, reply) => {
    const { id } = req.params as { id: string };
    const plan = (req.body as { plan?: unknown } | undefined)?.plan;
    if (!isPlan(plan)) return reply.code(400).send({ error: { code: 'BAD', message: 'plan must be pilot, basic or pro' } });
    const { data: s } = await db.from('subscriptions').update({ plan, requested_plan: null, updated_at: new Date().toISOString() }).eq('merchant_id', id).select('id').maybeSingle();
    if (!s) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'no subscription for that shop' } });
    await db.from('merchants').update({ plan }).eq('id', id);
    await db.from('audit_log').insert({ merchant_id: id, actor: 'platform', user_id: req.platformCtx!.authUserId, action: 'plan_changed', entity: 'subscription', entity_id: s.id, diff: { plan } });
    await notify(db, id, { type: 'system', title: `Your plan is now ${PLANS[plan].label}`, body: `Up to ${PLANS[plan].conversations.toLocaleString('en-PK')} conversations a month. The new price applies from your next invoice.`, data: { action: 'plan_changed', plan } });
    return reply.send({ ok: true, plan });
  });

  app.post('/api/v1/platform/merchants/:id/unsuspend', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { data: m } = await db.from('merchants').select('id, settings, status').eq('id', id).maybeSingle();
    if (!m) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'merchant not found' } });
    if (m.status !== 'suspended') return reply.code(409).send({ error: { code: 'NOT_SUSPENDED', message: 'not suspended' } });
    const settings = { ...(m.settings as Record<string, unknown>) };
    delete settings.suspension;
    await db.from('merchants').update({ status: 'active', settings }).eq('id', id);
    forgetLogins();
    forgetShops();
    await db.from('audit_log').insert({ merchant_id: id, actor: 'platform', user_id: req.platformCtx!.authUserId, action: 'unsuspend', entity: 'merchant', entity_id: id, diff: {} });
    await notify(db, id, { type: 'system', title: 'Your shop is active again', body: 'The suspension has been lifted. The bot is replying and the portal works normally.', data: { action: 'unsuspended' } });
    return reply.send({ ok: true, status: 'active' });
  });
}
