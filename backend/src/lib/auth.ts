import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { loadConfig } from '../config';
import { getAnonClient, getServiceClient } from './supabase';

export type Role = 'owner' | 'manager' | 'staff';
export interface MerchantCtx {
  merchantId: string;
  role: Role;
  memberId?: string; // merchant_users.id — what the *_by_user_id audit columns reference
  isPlatformAdmin: boolean;
  /** merchants.status === 'suspended' (M6): the bot is silent and the portal is read-only. */
  suspended?: boolean;
}
/** The platform owner (M6): a `platform_admins` row, or the pilot admin token. May have no shop. */
export interface PlatformCtx {
  authUserId: string | null;
  email: string | null;
  via: 'jwt' | 'token';
}

declare module 'fastify' {
  interface FastifyRequest {
    merchantCtx?: MerchantCtx;
    platformCtx?: PlatformCtx;
  }
}

/** The single pilot/default merchant (token-auth path) — resolved via the default WhatsApp number. */
let defaultMerchantCache: string | undefined;
export async function defaultMerchantId(): Promise<string | undefined> {
  if (defaultMerchantCache) return defaultMerchantCache;
  const cfg = loadConfig();
  const db = getServiceClient();
  if (cfg.META_DEFAULT_PHONE_NUMBER_ID) {
    const r = await db.from('whatsapp_numbers').select('merchant_id').eq('phone_number_id', cfg.META_DEFAULT_PHONE_NUMBER_ID).maybeSingle();
    defaultMerchantCache = r.data?.merchant_id;
  }
  if (!defaultMerchantCache) {
    const m = await db.from('merchants').select('id').order('created_at').limit(1).maybeSingle();
    defaultMerchantCache = m.data?.id;
  }
  return defaultMerchantCache;
}

// Brute-force brake on the shared admin token: after 10 wrong guesses FROM ONE IP, every
// admin-token attempt from that IP (right or wrong) is refused until its 15-minute window rolls
// over (P6, FR-P6.4: a stranger's guesses cannot lock the owner out). Portal logins use
// Supabase JWTs and are unaffected. In-process: one instance only.
const MAX_FAILS = 10;
const FAIL_WINDOW_MS = 15 * 60_000;
const fails = new Map<string, { n: number; since: number }>();
const sha256 = (s: string): Buffer => crypto.createHash('sha256').update(s).digest();

/** Constant-time check against ADMIN_API_TOKEN (hashing equalises lengths for timingSafeEqual). */
export function isAdminToken(tok: unknown, ip = 'unknown'): boolean {
  const want = loadConfig().ADMIN_API_TOKEN;
  if (!want || typeof tok !== 'string' || !tok) return false;
  const now = Date.now();
  if (fails.size > 10_000) for (const [k, f] of fails) if (now - f.since > FAIL_WINDOW_MS) fails.delete(k);
  let f = fails.get(ip);
  if (!f || now - f.since > FAIL_WINDOW_MS) { f = { n: 0, since: now }; fails.set(ip, f); }
  if (f.n >= MAX_FAILS) return false;
  const ok = crypto.timingSafeEqual(sha256(tok), sha256(want));
  if (!ok) f.n++;
  return ok;
}
/** Tests only. */
export const _resetAdminTokenFails = (): void => fails.clear();

async function adminCtx(): Promise<MerchantCtx | null> {
  const mid = await defaultMerchantId();
  return mid ? { merchantId: mid, role: 'owner', isPlatformAdmin: true } : null;
}

/** A verified Supabase user — who they are, with the metadata the signup form stored. */
export interface AuthUser {
  id: string;
  email: string;
  metadata: Record<string, unknown>;
}

/** The Bearer value when it looks like a JWT (three dot-separated parts), else null. */
function bearerJwt(req: FastifyRequest): string | null {
  const authz = req.headers.authorization;
  const bearer = authz?.startsWith('Bearer ') ? authz.slice(7).trim() : null;
  return bearer && bearer.split('.').length === 3 ? bearer : null;
}

/**
 * Verify the JWT only — no merchant membership required. This is the one path a user takes
 * before they own a shop (POST /api/v1/signup/bootstrap). Everything else goes through resolveCtx.
 */
export async function resolveAuthUser(req: FastifyRequest): Promise<AuthUser | null> {
  const token = bearerJwt(req);
  if (!token) return null;
  const { data, error } = await getAnonClient().auth.getUser(token);
  // Review P1-1: an unconfirmed email proves nothing, whatever the project's "confirm email" toggle says.
  if (error || !data.user?.email || !data.user.email_confirmed_at) return null;
  return { id: data.user.id, email: data.user.email, metadata: (data.user.user_metadata ?? {}) as Record<string, unknown> };
}

/** A valid JWT whose user owns no shop yet: the portal redirects to /auth/confirmed, which bootstraps one. */
export const NO_MEMBERSHIP = { error: { code: 'no_membership', message: 'This login has no shop yet' } };

export type Authn =
  | { kind: 'ctx'; ctx: MerchantCtx; platform?: PlatformCtx }
  | { kind: 'platform'; platform: PlatformCtx } // a platform admin with no shop of their own (IC-7)
  | { kind: 'no_membership' }
  | { kind: 'anonymous' };

/**
 * Is this auth user an active platform admin? (`platform_admins`, 0001.) An admin invited by email
 * (F2: a row with `auth_user_id` null) is bound to the auth user at their first login, and only
 * when Supabase says the email is confirmed — an unconfirmed address proves nothing.
 */
export async function platformAdminFor(authUserId: string, email?: string | null, emailConfirmed = false): Promise<{ email: string | null } | null> {
  const db = getServiceClient();
  const { data } = await db.from('platform_admins').select('email').eq('auth_user_id', authUserId).eq('is_active', true).maybeSingle();
  if (data) return { email: (data.email as string | null) ?? null };
  const e = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!e || !emailConfirmed) return null;
  const invited = await db.from('platform_admins').select('id, email').eq('email', e).is('auth_user_id', null).eq('is_active', true).maybeSingle();
  if (!invited.data) return null;
  // Conditional on auth_user_id still null, so two first logins cannot both bind the same row.
  const bound = await db.from('platform_admins').update({ auth_user_id: authUserId, updated_at: new Date().toISOString() }).eq('id', invited.data.id).is('auth_user_id', null).select('id').maybeSingle();
  return bound.data ? { email: (invited.data.email as string | null) ?? null } : null;
}

async function jwtAuthn(token: string): Promise<Authn> {
  const { data, error } = await getAnonClient().auth.getUser(token);
  if (error || !data.user) return { kind: 'anonymous' };
  const [mu, admin] = await Promise.all([
    getServiceClient()
      .from('merchant_users')
      .select('id, merchant_id, role, merchants(status)')
      .eq('auth_user_id', data.user.id)
      .eq('is_active', true)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
    platformAdminFor(data.user.id, data.user.email ?? null, !!data.user.email_confirmed_at),
  ]);
  const platform: PlatformCtx | undefined = admin ? { authUserId: data.user.id, email: admin.email ?? data.user.email ?? null, via: 'jwt' } : undefined;
  // IC-7: a platform admin without a membership is never "no_membership" (that would bootstrap a shop for them).
  if (!mu.data) return platform ? { kind: 'platform', platform } : { kind: 'no_membership' };
  const status = (mu.data as { merchants?: { status?: string } | null }).merchants?.status;
  return {
    kind: 'ctx',
    ctx: { merchantId: mu.data.merchant_id as string, role: mu.data.role as Role, memberId: mu.data.id as string, isPlatformAdmin: !!platform, suspended: status === 'suspended' },
    platform,
  };
}

// A checked login is remembered for a minute: the check is three trips to Supabase, one after another, and
// every request of every page paid them. Concurrent requests share the one check in flight. Only a login
// that opened something is kept: a refusal is checked again, and so is "no shop yet", because the next
// request may come right after the shop was created. In-process, like the limits above: one instance only.
const LOGIN_TTL_MS = 60_000;
const logins = new Map<string, { until: number; authn: Promise<Authn> }>();

/**
 * Drop every remembered login. Call it after any write that changes who may do what (suspending a shop,
 * adding or removing a platform admin), so it takes effect at once. A change made directly in the
 * database, a password change and a sign-out elsewhere take up to a minute.
 */
export const forgetLogins = (): void => logins.clear();

/** When the token itself ends (`exp`), in ms. 0 when it does not say, so it is never remembered. */
function tokenEnds(token: string): number {
  try {
    const { exp } = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as { exp?: unknown };
    return typeof exp === 'number' ? exp * 1000 : 0;
  } catch {
    return 0;
  }
}

function rememberedAuthn(token: string): Promise<Authn> {
  const now = Date.now();
  const hit = logins.get(token);
  if (hit && hit.until > now) return hit.authn;
  if (logins.size > 1_000) for (const [k, v] of logins) if (v.until <= now) logins.delete(k);
  const entry = { until: Math.min(now + LOGIN_TTL_MS, tokenEnds(token)), authn: jwtAuthn(token) };
  logins.set(token, entry);
  const drop = (): void => { if (logins.get(token) === entry) logins.delete(token); };
  entry.authn.then((a) => { if (a.kind !== 'ctx' && a.kind !== 'platform') drop(); }, drop);
  return entry.authn;
}

// Memoised per request: the rate limiter (P6) asks who is calling before the route's own gate does.
const authnCache = new WeakMap<FastifyRequest, Promise<Authn>>();
export function authenticate(req: FastifyRequest): Promise<Authn> {
  let p = authnCache.get(req);
  if (!p) { p = authenticateOnce(req); authnCache.set(req, p); }
  return p;
}

async function authenticateOnce(req: FastifyRequest): Promise<Authn> {
  const jwt = bearerJwt(req);
  if (jwt) return rememberedAuthn(jwt);
  const authz = req.headers.authorization;
  const bearer = authz?.startsWith('Bearer ') ? authz.slice(7).trim() : null;
  const ctx = isAdminToken(bearer ?? req.headers['x-admin-token'], req.ip) ? await adminCtx() : null;
  if (!ctx) return { kind: 'anonymous' };
  const { data: m } = await getServiceClient().from('merchants').select('status').eq('id', ctx.merchantId).maybeSingle();
  ctx.suspended = m?.status === 'suspended';
  return { kind: 'ctx', ctx, platform: { authUserId: null, email: null, via: 'token' } };
}

/** Routes a suspended shop may still use: the portal needs them to show the suspension notice. */
const SUSPENDED_OK = new Set(['GET /api/v1/admin/me', 'GET /api/v1/admin/settings', 'GET /api/v1/admin/notifications', 'POST /api/v1/admin/notifications/read']);

/**
 * preHandler for every merchant route (SRS Part 0.3): resolves the caller's shop into
 * req.merchantCtx or ends the request — 401 with no login, 401 `no_membership` for a user
 * without a shop, and 403 for a caller that has no shop to act on (a platform admin without a
 * membership, once M6 lets resolveCtx return one). New route files apply it themselves:
 *   app.addHook('preHandler', requireMerchant)
 */
export async function requireMerchant(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const a = await authenticate(req);
  if (a.kind === 'anonymous') return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'login required' } });
  if (a.kind === 'no_membership') return reply.code(401).send(NO_MEMBERSHIP);
  if (a.kind === 'platform') return reply.code(403).send({ error: { code: 'NO_SHOP', message: 'This account has no shop to act on; open the platform console' } });
  if (a.ctx.suspended && !SUSPENDED_OK.has(`${req.method} ${req.routeOptions?.url ?? ''}`)) {
    return reply.code(403).send({ error: { code: 'merchant_suspended', message: 'This shop is suspended. The portal is read-only until the suspension is lifted.' } });
  }
  req.merchantCtx = a.ctx;
  if (a.platform) req.platformCtx = a.platform;
}

/** preHandler for /api/v1/platform/* (M6): the platform owner, with or without a shop, or the pilot token. */
export async function requirePlatformAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const a = await authenticate(req);
  if (a.kind === 'anonymous') return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'login required' } });
  const platform = a.kind === 'platform' ? a.platform : a.kind === 'ctx' ? a.platform : undefined;
  if (!platform) return reply.code(403).send({ error: { code: 'PLATFORM_ONLY', message: 'Platform owners only' } });
  req.platformCtx = platform;
  if (a.kind === 'ctx') req.merchantCtx = a.ctx;
}

/**
 * Resolve the caller's merchant context (DUAL AUTH):
 *  (a) Authorization: Bearer <supabase-jwt> → verified user → their merchant_users membership.
 *  (b) ADMIN_API_TOKEN as the Bearer value or x-admin-token → platform-admin, scoped to the
 *      default merchant (pilot fallback).
 * merchant_id is ALWAYS derived here — never taken from client input.
 */
export async function resolveCtx(req: FastifyRequest): Promise<MerchantCtx | null> {
  const a = await authenticate(req);
  return a.kind === 'ctx' ? a.ctx : null;
}

/**
 * Owner, manager or platform admin (docs/spec/09 §2.3). Gates everything staff may not do:
 * verify/reject payments, bank accounts, catalog and settings writes, and reading `cost`.
 */
export function isManager(ctx: MerchantCtx): boolean {
  return ctx.isPlatformAdmin || ctx.role === 'owner' || ctx.role === 'manager';
}

export function forbid(reply: FastifyReply): void {
  reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Only an owner or manager can do this' } });
}
