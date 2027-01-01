// API client — same-origin (/api proxied to backend). Auth = Supabase JWT (Bearer).
import { beforeRetry, tell, watch } from './connection';
import { accessToken, getSupabase } from './supabase';

/**
 * What a page gets when no answer came: one like any other failure, so that no page forgets it. "Verify" once
 * showed an order as paid while nothing had been saved. fetch() throws a TypeError when the request did not
 * get through; anything else went wrong on our side, and is not blamed on the visitor's internet.
 */
const noAnswer = (e: unknown): Response => (e instanceof TypeError
  ? Response.json({ error: { code: 'OFFLINE', message: 'Your internet connection dropped, so nothing was saved. Check your internet and try again.' } }, { status: 503 })
  : Response.json({ error: { code: 'PROXY', message: 'Our server is not answering. Try again in a minute.' } }, { status: 502 }));

export async function api(path: string, opts: RequestInit = {}): Promise<Response> {
  // priority 'low' is for what nobody waits for, such as the badge in the menu: no word about slow internet for that.
  const answer = call(path, opts);
  const res = await (opts.priority === 'low' ? answer : watch(answer)).catch(noAnswer);
  const code = await failure(res);
  tell(code === 'OFFLINE' ? 'offline' : code === 'PROXY' ? 'server' : 'ok'); // AppShell shows a line for either
  return res;
}
const failure = async (res: Response): Promise<string | undefined> => (res.status === 502 || res.status === 503
  ? ((await res.clone().json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code : undefined);

async function call(path: string, opts: RequestInit): Promise<Response> {
  const token = await accessToken();
  const headers: Record<string, string> = { ...((opts.headers as Record<string, string>) || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.body != null) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { ...opts, headers });
  if (res.status === 401 && typeof window !== 'undefined' && !path.includes('/config')) {
    // A valid login with no shop yet is sent to bootstrap one, not back to /login (that was a loop).
    const j = (await res.clone().json().catch(() => null)) as { error?: { code?: string } } | null;
    window.location.href = j?.error?.code === 'no_membership' ? '/auth/confirmed' : '/login';
  }
  // M6: the platform owner has no shop; every merchant page sends them to the console.
  if (res.status === 403 && typeof window !== 'undefined' && !window.location.pathname.startsWith('/platform')) {
    const j = (await res.clone().json().catch(() => null)) as { error?: { code?: string } } | null;
    if (j?.error?.code === 'NO_SHOP') window.location.href = '/platform';
  }
  return res;
}

// ── Self-service signup and password reset (P1). Auth lives in Supabase; the backend only
// gates signup and creates the shop. The portal's own origin is the redirect target.

export interface SignupData {
  shopName: string;
  ownerName: string;
  phone: string;
  attestations: { noProhibitedGoods: true; optInOnly: true };
}

/** Is this email allowed to create a shop right now (allow-list until signup opens)? */
export async function checkSignup(email: string): Promise<boolean> {
  const r = await fetch('/api/v1/signup/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
  const j = (await r.json().catch(() => null)) as { allowed?: boolean } | null;
  return j?.allowed === true;
}

/** Why a login call failed when the person did nothing wrong, else null. */
const notTheirFault = (e: { status?: number }): string | null =>
  e.status === 429 ? 'Too many tries. Wait a few minutes and try again.'
    : !e.status || e.status >= 500 ? 'We could not reach the login service. Check your internet and try again.' : null;

/**
 * Our emails link to the portal with ?token_hash=… (templates in db/README.md); this trades it for a
 * login. It works once, so the answer is kept: React runs effects twice in development. False when the
 * address has none, or when it was used or has expired.
 */
let emailLink: Promise<boolean> | undefined;
export function openEmailLink(type: 'email' | 'recovery'): Promise<boolean> {
  emailLink ??= (async () => {
    const token_hash = new URLSearchParams(window.location.search).get('token_hash');
    if (!token_hash) return false;
    const { data, error } = await (await getSupabase()).auth.verifyOtp({ token_hash, type });
    if (error || !data.session) return false;
    window.history.replaceState(null, '', window.location.pathname);
    return true;
  })();
  return emailLink;
}

/** Create the auth user; Supabase emails a confirmation link that lands on /auth/confirmed. */
export async function signUp(email: string, password: string, data: SignupData): Promise<{ ok: true } | { ok: false; exists: boolean; message: string }> {
  const sb = await getSupabase();
  const { data: res, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: `${window.location.origin}/auth/confirmed`, data } });
  if (error) {
    const exists = (error as { code?: string }).code === 'user_already_exists' || /already/i.test(error.message);
    return { ok: false, exists, message: notTheirFault(error) ?? error.message };
  }
  // With "Confirm email" on, a repeat signup is answered with a user that has no identities.
  if (res.user && Array.isArray(res.user.identities) && res.user.identities.length === 0) return { ok: false, exists: true, message: 'already registered' };
  return { ok: true };
}

/** Turn the confirmed login into a shop (idempotent); the response carries { merchantId, role }. */
export function bootstrap(details: { shopName: string; ownerName: string; phone: string } | null = null): Promise<Response> {
  return api('/api/v1/signup/bootstrap', { method: 'POST', body: JSON.stringify(details ?? {}) });
}

/**
 * Ask Supabase to email a reset link. Returns null when it accepted the request, else a message for
 * the user. Supabase answers an unknown email the same as a known one, so showing its errors reveals
 * nothing about who has an account; hiding them made a rate limit or a mailer failure look sent.
 */
export async function sendPasswordReset(email: string): Promise<string | null> {
  const sb = await getSupabase();
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/auth/reset` });
  if (!error) return null;
  const code = (error as { code?: string }).code;
  if (error.status === 429 || code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') {
    return 'Too many reset emails were requested. Wait a few minutes and try again.';
  }
  if (code === 'email_address_invalid' || code === 'validation_failed') return 'Enter a valid email address.';
  return 'We could not send the reset email right now. Try again in a few minutes.';
}

export async function updatePassword(password: string): Promise<string | null> {
  const sb = await getSupabase();
  const { error } = await sb.auth.updateUser({ password });
  return error ? notTheirFault(error) ?? error.message : null;
}

/** The server's error message from a failed response, for a toast. */
export async function apiError(r: Response): Promise<string> {
  const j = (await r.json().catch(() => null)) as { error?: { message?: string } } | null;
  return j?.error?.message ?? `Request failed (${r.status})`;
}

/** Parsed JSON of a successful response. Rejects on an error status, so an error body is never rendered as data. */
export function apiJson<T = unknown>(path: string, opts?: RequestInit): Promise<T> {
  const method = (opts?.method ?? 'GET').toUpperCase();
  if (method !== 'GET') return fetchJson<T>(path, opts);
  // In-flight only: a GET already on the wire is shared, nothing is kept once it lands.
  let p = inflight.get(path) as Promise<T> | undefined;
  if (!p) {
    p = fetchJson<T>(path, opts).finally(() => inflight.delete(path));
    inflight.set(path, p);
  }
  return p;
}
const inflight = new Map<string, Promise<unknown>>();
async function fetchJson<T>(path: string, opts?: RequestInit): Promise<T> {
  let r = await api(path, opts);
  // A read is asked again until the internet is back, or the page would keep its grey boxes for good. Never a write.
  while ((opts?.method ?? 'GET').toUpperCase() === 'GET' && (await failure(r)) === 'OFFLINE') {
    await beforeRetry();
    r = await api(path, opts);
  }
  if (!r.ok) throw new Error(await apiError(r));
  return r.json() as Promise<T>;
}

/** True on success; otherwise the reason the form should show (review P1-10: an unconfirmed email is not a wrong password). */
export async function signIn(email: string, password: string): Promise<true | string> {
  const { error } = await (await getSupabase()).auth.signInWithPassword({ email, password });
  if (!error) return true;
  const code = (error as { code?: string }).code;
  if (code === 'email_not_confirmed' || /not confirmed/i.test(error.message)) return 'Confirm your email first: open the link we sent you, or sign up again for a new one.';
  return notTheirFault(error) ?? 'Wrong email or password.';
}

/**
 * `first` still needs the login. The servers get 5 s, then this device forgets the login whatever came of it:
 * supabase-js keeps it when its call fails, so without internet "Log out" left the shop open on a shared phone.
 */
export async function signOut(first: () => Promise<void>): Promise<void> {
  const told = first().catch(() => {}).then(getSupabase).then((sb) => sb.auth.signOut());
  await Promise.race([told, new Promise((r) => setTimeout(r, 5_000))]).catch(() => {});
  try { localStorage.removeItem('sk_auth'); } catch { /* storage blocked */ }
}

export async function hasSession(): Promise<boolean> {
  return !!(await accessToken());
}

export const rs = (paisa: number): string => `Rs ${Math.round((paisa ?? 0) / 100).toLocaleString('en-PK')}`;

/** Format an ISO timestamp in Pakistan time, e.g. "06 Jul, 5:45 pm". */
export function dt(iso: string | null | undefined, withYear = false): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    timeZone: 'Asia/Karachi',
    day: '2-digit',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}
