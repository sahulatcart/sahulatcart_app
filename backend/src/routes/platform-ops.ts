import type { FastifyInstance } from 'fastify';
import { getServiceClient } from '../lib/supabase';
import { forgetLogins, requirePlatformAdmin } from '../lib/auth';
import { _resetSignupGateCache, signupGate } from '../lib/signup';
import { isUnpaid, type Subscription } from '../lib/billing';
import { changeWebsiteAccess, websiteAccess } from '../web-chat/access';

/**
 * /api/v1/platform/* — the founders' panel beyond the shop list (docs/launch/PLATFORM-PANEL-FAZAL.md).
 * F1: the audit-log reader and the job heartbeats. F2: platform admins invited by email.
 * Uzair's U2 (inbox) and U3 (sign-up settings) append their routes to this file.
 * Guarded like routes/platform.ts: a `platform_admins` JWT or the pilot ADMIN_API_TOKEN.
 */

const MAX_PAGE = 100;
const EMAIL_RE = /^\S+@\S+\.\S+$/;
const MAX_EMAIL = 254;
const MAX_NAME = 80;

const bad = (message: string) => ({ error: { code: 'BAD', message } });

export async function platformOpsRoutes(app: FastifyInstance): Promise<void> {
  const db = getServiceClient();
  app.addHook('preHandler', requirePlatformAdmin);

  // ── F1: audit log, newest first, keyset paging on created_at ──
  app.get('/api/v1/platform/audit', async (req, reply) => {
    const q = (req.query ?? {}) as { merchantId?: string; action?: string; before?: string; limit?: string };
    const limit = Math.min(MAX_PAGE, Math.max(1, Number.parseInt(q.limit ?? '', 10) || 50));
    let query = db
      .from('audit_log')
      .select('id, merchant_id, actor, user_id, action, entity, entity_id, diff, created_at, merchants(business_name)')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (q.merchantId) query = query.eq('merchant_id', q.merchantId);
    if (q.action) query = query.eq('action', q.action.trim());
    if (q.before) query = query.lt('created_at', q.before);
    const { data, error } = await query;
    if (error) return reply.code(500).send({ error: { code: 'DB', message: 'could not read the audit log' } });
    const rows = (data ?? []).map((r) => {
      const { merchants, ...rest } = r as typeof r & { merchants?: { business_name?: string } | null };
      return { ...rest, businessName: merchants?.business_name ?? null };
    });
    const nextBefore = rows.length === limit ? (rows[rows.length - 1]!.created_at as string) : null;
    return reply.send({ rows, nextBefore });
  });

  app.get('/api/v1/platform/jobs', async (_req, reply) => {
    const { data, error } = await db.from('job_runs').select('*').order('job', { ascending: true });
    if (error) return reply.code(500).send({ error: { code: 'DB', message: 'could not read job runs (is migration 0020 applied?)' } });
    return reply.send({ jobs: data ?? [] });
  });

  // ── U2: the founders' inbox (platform_notifications, written by notifyPlatform) ──
  app.get('/api/v1/platform/inbox', async (req, reply) => {
    if ((req.query as { count?: string } | undefined)?.count === '1') {
      const { count } = await db.from('platform_notifications').select('id', { count: 'exact', head: true }).is('read_at', null);
      return reply.send({ unread: count ?? 0 });
    }
    const { data, error } = await db
      .from('platform_notifications')
      .select('id, kind, merchant_id, title, body, data, read_at, created_at, merchants(business_name, phone)')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) return reply.code(500).send({ error: { code: 'DB', message: 'could not read the inbox (is migration 0020 applied?)' } });
    const notifications = (data ?? []).map((r) => {
      const { merchants, ...rest } = r as typeof r & { merchants?: { business_name?: string; phone?: string | null } | null };
      return { ...rest, businessName: merchants?.business_name ?? null, ownerPhone: merchants?.phone ?? null };
    });
    return reply.send({ notifications });
  });

  app.post('/api/v1/platform/inbox/read', async (req, reply) => {
    const ids = (req.body as { ids?: unknown } | undefined)?.ids;
    if (ids !== undefined && (!Array.isArray(ids) || ids.length > MAX_PAGE || !ids.every((x) => typeof x === 'string'))) return reply.code(400).send(bad('ids must be up to 100 strings'));
    let q = db.from('platform_notifications').update({ read_at: new Date().toISOString() }).is('read_at', null);
    if (Array.isArray(ids)) q = q.in('id', ids as string[]);
    const { error } = await q;
    if (error) return reply.code(500).send({ error: { code: 'DB', message: 'could not mark the inbox read' } });
    return reply.send({ ok: true });
  });

  // ── F2: platform admins, invited by email and bound at their first confirmed login (lib/auth.ts) ──
  app.get('/api/v1/platform/admins', async (_req, reply) => {
    const { data } = await db.from('platform_admins').select('id, name, email, is_active, auth_user_id, created_at').order('created_at', { ascending: true });
    return reply.send({ admins: data ?? [] });
  });

  app.post('/api/v1/platform/admins', async (req, reply) => {
    const body = (req.body ?? {}) as { email?: unknown; name?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email || email.length > MAX_EMAIL || !EMAIL_RE.test(email)) return reply.code(400).send(bad('a valid email is required'));
    const name = (typeof body.name === 'string' ? body.name.trim().slice(0, MAX_NAME) : '') || null;
    const by = req.platformCtx!.authUserId;
    const existing = await db.from('platform_admins').select('id, is_active').eq('email', email).maybeSingle();
    let id: string;
    let reactivated = false;
    if (existing.data) {
      if (existing.data.is_active) return reply.code(409).send({ error: { code: 'ALREADY', message: 'already a platform admin' } });
      await db.from('platform_admins').update({ is_active: true, ...(name ? { name } : {}), updated_at: new Date().toISOString() }).eq('id', existing.data.id);
      id = existing.data.id as string;
      reactivated = true;
    } else {
      const { data, error } = await db.from('platform_admins').insert({ email, name, auth_user_id: null, is_active: true }).select('id').single();
      if (error || !data) return reply.code(500).send({ error: { code: 'DB', message: 'could not add the admin' } });
      id = data.id as string;
    }
    forgetLogins();
    await db.from('audit_log').insert({ merchant_id: null, actor: 'platform', user_id: by, action: 'platform_admin_added', entity: 'platform_admin', entity_id: id, diff: { email, reactivated } });
    return reply.send({ ok: true, id, reactivated });
  });

  app.delete('/api/v1/platform/admins/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const me = req.platformCtx!.authUserId;
    const { data: row } = await db.from('platform_admins').select('id, email, auth_user_id, is_active').eq('id', id).maybeSingle();
    if (!row) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'admin not found' } });
    if (!row.is_active) return reply.code(409).send({ error: { code: 'ALREADY', message: 'already inactive' } });
    if (me && row.auth_user_id === me) return reply.code(409).send({ error: { code: 'self', message: 'You cannot remove yourself' } });
    const active = await db.from('platform_admins').select('id', { count: 'exact', head: true }).eq('is_active', true);
    if ((active.count ?? 0) <= 1) return reply.code(409).send({ error: { code: 'last_admin', message: 'The last platform admin cannot be removed' } });
    await db.from('platform_admins').update({ is_active: false, updated_at: new Date().toISOString() }).eq('id', id);
    forgetLogins();
    await db.from('audit_log').insert({ merchant_id: null, actor: 'platform', user_id: me, action: 'platform_admin_removed', entity: 'platform_admin', entity_id: id, diff: { email: row.email } });
    return reply.send({ ok: true });
  });

  // ── U3: who may open a shop. platform_settings keys signup_open / signup_allowlist; env is the fallback. ──
  app.get('/api/v1/platform/signup', async (_req, reply) => {
    _resetSignupGateCache(); // the panel always shows what is stored now, not the minute-old cache
    const g = await signupGate(db);
    return reply.send({ open: g.SIGNUP_OPEN, allowlist: g.allowlist, source: g.source });
  });

  app.put('/api/v1/platform/signup', async (req, reply) => {
    const body = (req.body ?? {}) as { open?: unknown; allowlist?: unknown };
    if (typeof body.open !== 'boolean') return reply.code(400).send(bad('open must be true or false'));
    if (!Array.isArray(body.allowlist) || body.allowlist.length > 500 || !body.allowlist.every((x) => typeof x === 'string')) return reply.code(400).send(bad('allowlist must be up to 500 emails'));
    const allowlist = [...new Set((body.allowlist as string[]).map((s) => s.trim().toLowerCase()).filter(Boolean))];
    const badEmail = allowlist.find((e) => e.length > MAX_EMAIL || !EMAIL_RE.test(e));
    if (badEmail) return reply.code(400).send(bad(`not an email: ${badEmail}`));
    const by = req.platformCtx!.authUserId;
    const updated_at = new Date().toISOString();
    for (const row of [{ key: 'signup_open', value: body.open }, { key: 'signup_allowlist', value: allowlist }]) {
      const { error } = await db.from('platform_settings').upsert({ ...row, updated_at, updated_by: by }, { onConflict: 'key' });
      if (error) return reply.code(500).send({ error: { code: 'DB', message: 'could not save the sign-up settings (is migration 0020 applied?)' } });
    }
    _resetSignupGateCache();
    // The count, never the list: the same rule as /api/v1/config.
    await db.from('audit_log').insert({ merchant_id: null, actor: 'platform', user_id: by, action: 'signup_settings_changed', entity: 'platform_settings', entity_id: null, diff: { open: body.open, count: allowlist.length } });
    return reply.send({ ok: true, open: body.open, count: allowlist.length });
  });

  // ── The website bot: which shops may use it, and one stop for all of them ──
  /** Every shop, with what decides whether to open it: its plan, whether it has paid, and where the bot runs. The founders' switch beats the plan both ways. */
  app.get('/api/v1/platform/website-bot', async (_req, reply) => {
    const [{ on, shops, announced, saved }, all, subs, sites] = await Promise.all([
      websiteAccess(db),
      db.from('merchants').select('id, business_name, plan').order('business_name'),
      db.from('subscriptions').select('merchant_id, plan, status'),
      db.from('website_sites').select('host, merchant_id, last_seen_at').order('created_at', { ascending: true }),
    ]);
    if (all.error || subs.error || sites.error) return reply.code(500).send({ error: { code: 'DB', message: 'could not read the shops, try again' } });
    return reply.send({ on: on || !saved, announced, shops: all.data.map((m) => {
      const sub = (subs.data as (Pick<Subscription, 'plan' | 'status'> & { merchant_id: string })[]).find((s) => s.merchant_id === m.id) ?? null;
      return { id: m.id, name: m.business_name, open: shops.includes(m.id), plan: sub?.plan ?? m.plan, unpaid: isUnpaid(sub), sites: sites.data.filter((s) => s.merchant_id === m.id).map((s) => ({ host: s.host, seenAt: s.last_seen_at })) };
    }) });
  });

  /**
   * `on` off silences the website bot of every shop at once; the list of shops is kept for when it is on again.
   * `announced` shows it, blurred, to the shops that do not have it. Off: only the opened shops know it exists.
   */
  app.put('/api/v1/platform/website-bot', async (req, reply) => {
    const { on, announced } = (req.body ?? {}) as { on?: unknown; announced?: unknown };
    const by = req.platformCtx!.authUserId;
    const [change, action] = typeof on === 'boolean' ? [{ on }, on ? 'website_bot_on' : 'website_bot_off'] as const
      : typeof announced === 'boolean' ? [{ announced }, announced ? 'website_bot_announced' : 'website_bot_hidden'] as const
      : [null, null] as const;
    if (!change) return reply.code(400).send(bad('on or announced must be true or false'));
    await changeWebsiteAccess(db, by, () => change);
    await db.from('audit_log').insert({ merchant_id: null, actor: 'platform', user_id: by, action, entity: 'platform_settings', entity_id: null, diff: {} });
    return reply.send({ ok: true, ...change });
  });

  app.put('/api/v1/platform/merchants/:id/website-bot', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { open } = (req.body ?? {}) as { open?: unknown };
    if (typeof open !== 'boolean') return reply.code(400).send(bad('open must be true or false'));
    const { data: m } = await db.from('merchants').select('id').eq('id', id).maybeSingle();
    if (!m) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'merchant not found' } });
    const by = req.platformCtx!.authUserId;
    // Opening the first shop ever also switches it on; after that only the switch above does.
    await changeWebsiteAccess(db, by, (now) => {
      const others = now.shops.filter((s) => s !== id);
      return { on: now.on || !now.saved, shops: open ? [...others, id] : others };
    });
    await db.from('audit_log').insert({ merchant_id: id, actor: 'platform', user_id: by, action: open ? 'website_bot_opened' : 'website_bot_closed', entity: 'merchant', entity_id: id, diff: {} });
    return reply.send({ ok: true, open });
  });
}
