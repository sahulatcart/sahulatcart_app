// Supabase through the portal's own address (/sb/…, app/sb/[...path]/route.ts). On a Jazz line supabase.co
// never answered (2026-12-05), so a merchant there could not log in. The browser now talks only to the
// portal, and this server passes on the few requests the portal makes. Everything else is refused.

const ALLOWED: [methods: string[], path: RegExp][] = [
  [['POST'], /^\/auth\/v1\/(token|signup|recover|verify|logout)$/],
  [['GET', 'PUT'], /^\/auth\/v1\/user$/],
  // No "%" in a file path: an encoded slash could climb out of the bucket.
  [['GET'], /^\/storage\/v1\/object\/(public\/product-images|sign\/(payment-screenshots|order-slips))\/[\w./-]+$/],
];
const SEND = ['apikey', 'authorization', 'content-type', 'x-client-info', 'x-supabase-api-version'];
// Without x-supabase-api-version the client cannot read Supabase's error codes ("email_not_confirmed").
const RETURN = ['content-type', 'x-supabase-api-version', 'retry-after'];
// These files come from buyers and are served from the portal's own address, where a web page or an SVG
// could read the merchant's login. Only plain pictures and PDFs pass.
const SAFE_FILE = /^(image\/(png|jpeg|webp|gif)|application\/pdf)\s*(;|$)/i;
const MAX_BODY = 20_000;
const TIMEOUT_MS = 15_000;

// shortcut: Supabase counts every login as coming from this server (150 logins and renewals per 5 minutes in
// all), so one visitor may not use it up. Past a few hundred shops, send Sb-Forwarded-For with a secret key.
const PER_MINUTE = 30; // mobile networks put many people behind one address
const visitors = new Map<string, { n: number; until: number }>();
function tooMany(ip: string, now = Date.now()): boolean {
  if (visitors.size > 10_000) for (const [k, v] of visitors) if (v.until < now) visitors.delete(k);
  const v = visitors.get(ip);
  if (!v || v.until < now) {
    visitors.set(ip, { n: 1, until: now + 60_000 });
    return false;
  }
  return ++v.n > PER_MINUTE;
}

const refuse = (status: number, code: string, message: string): Response =>
  Response.json({ error_code: code, message }, { status, headers: { 'cache-control': 'no-store' } });

export async function relay(req: Request, supabaseUrl: string): Promise<Response> {
  const { pathname, search, searchParams } = new URL(req.url);
  const path = pathname.replace(/^\/sb(?=\/)/, '');
  if (!ALLOWED.some(([methods, re]) => methods.includes(req.method) && re.test(path))) return refuse(404, 'not_found', 'Not found');

  const file = path.startsWith('/storage/');
  // The client logs the merchant out on a 429 while renewing a login; on a 503 it keeps the login and retries.
  const busy = searchParams.get('grant_type') === 'refresh_token' ? 503 : 429;
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (!file && tooMany(ip)) return refuse(busy, 'over_request_rate_limit', 'Too many requests. Wait a minute and try again.');

  const headers = new Headers();
  for (const h of SEND) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  const body = req.method === 'GET' ? undefined : await req.text();
  if (body && body.length > MAX_BODY) return refuse(413, 'too_large', 'Request too large');

  let up: Response;
  let bytes: ArrayBuffer;
  try {
    up = await fetch(new URL(path + search, supabaseUrl), { method: req.method, headers, body, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    bytes = await up.arrayBuffer();
  } catch {
    return refuse(502, 'unreachable', 'The login service did not answer. Try again.');
  }

  if (file) {
    const type = up.headers.get('content-type') ?? '';
    if (!up.ok) return refuse(404, 'not_found', 'File not found');
    if (!SAFE_FILE.test(type)) return refuse(415, 'unsafe_file', 'This file type cannot be shown');
    // Every upload gets a new random name, so a product picture never changes. A receipt is never kept.
    const cache = path.includes('/public/') ? 'public, max-age=31536000, immutable' : 'private, no-store';
    return new Response(bytes, { headers: { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': cache } });
  }
  const out = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  for (const h of RETURN) {
    const v = up.headers.get(h);
    if (v) out.set(h, v);
  }
  const empty = up.status === 204 || up.status === 304;
  return new Response(empty ? null : bytes, { status: up.status === 429 ? busy : up.status, headers: out });
}
