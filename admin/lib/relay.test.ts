import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileUrl } from './format';
import { relay } from './relay';

const SB = 'https://project.supabase.co';
const upstream = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();
let visitor = 0;
beforeEach(() => { visitor++; upstream.mockReset(); vi.stubGlobal('fetch', upstream); });
afterEach(() => vi.unstubAllGlobals());

const call = (method: string, path: string, init: { headers?: Record<string, string>; body?: string } = {}) =>
  relay(new Request(`https://portal.test/sb${path}`, { method, headers: { 'x-forwarded-for': `10.0.0.${visitor}`, ...init.headers }, body: init.body }), SB);
const LOGIN = '/auth/v1/token?grant_type=password';
const RENEW = '/auth/v1/token?grant_type=refresh_token';
const PHOTO = '/storage/v1/object/public/product-images/m1/p1/a-1.jpg';

describe('the portal relay to Supabase', () => {
  it('passes a login on, with only the headers it needs', async () => {
    upstream.mockResolvedValue(Response.json({ access_token: 't' }));
    const r = await call('POST', LOGIN, { headers: { apikey: 'anon', authorization: 'Bearer anon', cookie: 'a=b' }, body: '{"email":"a@b.c"}' });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ access_token: 't' });
    expect(r.headers.get('cache-control')).toBe('no-store');
    const [url, init] = upstream.mock.calls[0];
    expect(url.href).toBe(`${SB}${LOGIN}`);
    expect(init.body).toBe('{"email":"a@b.c"}');
    expect(init.cache).toBe('no-store');
    const sent = new Headers(init.headers);
    expect([sent.get('apikey'), sent.get('authorization'), sent.get('cookie'), sent.get('x-forwarded-for')]).toEqual(['anon', 'Bearer anon', null, null]);
  });

  it("keeps Supabase's error code readable for the client", async () => {
    upstream.mockResolvedValue(Response.json({ code: 'email_not_confirmed' }, { status: 400, headers: { 'x-supabase-api-version': '2024-01-01' } }));
    const r = await call('POST', LOGIN, { body: '{}' });
    expect([r.status, r.headers.get('x-supabase-api-version')]).toEqual([400, '2024-01-01']);
  });

  it.each([
    ['GET', '/rest/v1/merchants?select=*'],
    ['POST', '/rest/v1/rpc/next_order_number'],
    ['GET', '/auth/v1/admin/users'],
    ['POST', '/auth/v1/admin/generate_link'],
    ['GET', '/auth/v1/token'],
    ['POST', PHOTO],
    ['GET', '/storage/v1/object/public/order-slips/m1/o1.pdf'],
    ['GET', '/storage/v1/object/payment-screenshots/m1/o1/a.jpg'],
    ['GET', '/storage/v1/object/public/product-images/../../../../rest/v1/merchants'],
    ['GET', '/storage/v1/object/public/product-images/%2e%2e/%2e%2e/list'],
    ['GET', '/storage/v1/object/public/product-images/..%2f..%2fpayment-screenshots/a.jpg'],
  ])('refuses %s %s', async (method, path) => {
    const r = await call(method, path);
    expect(r.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('serves a product picture, kept by the browser, and a receipt, never kept', async () => {
    upstream.mockImplementation(async () => new Response('img', { headers: { 'content-type': 'image/jpeg' } }));
    const photo = await call('GET', PHOTO);
    expect([photo.status, photo.headers.get('cache-control'), photo.headers.get('x-content-type-options')]).toEqual([200, 'public, max-age=31536000, immutable', 'nosniff']);
    const receipt = await call('GET', '/storage/v1/object/sign/payment-screenshots/m1/o1/a.jpg?token=x.y.z');
    expect([receipt.status, receipt.headers.get('cache-control')]).toEqual([200, 'private, no-store']);
    expect(upstream.mock.calls[1][0].search).toBe('?token=x.y.z');
    // The website chat's order receipts take the same way (backend/src/web-chat/channel.ts).
    expect((await call('GET', '/storage/v1/object/sign/order-slips/m1/o1.pdf?token=x.y.z')).headers.get('cache-control')).toBe('private, no-store');
  });

  it.each(['text/html', 'image/svg+xml', 'application/xhtml+xml', ''])('never serves a file of type "%s" from the portal', async (type) => {
    upstream.mockResolvedValue(new Response(new TextEncoder().encode('<script>1</script>'), { headers: type ? { 'content-type': type } : {} }));
    const r = await call('GET', PHOTO);
    expect(r.status).toBe(415);
    expect(await r.text()).not.toContain('<script>');
  });

  it('does not log a merchant out when Supabase is busy: a renewal gets 503, a login 429', async () => {
    upstream.mockImplementation(async () => Response.json({ code: 'over_request_rate_limit' }, { status: 429 }));
    expect((await call('POST', RENEW, { body: '{}' })).status).toBe(503);
    expect((await call('POST', LOGIN, { body: '{}' })).status).toBe(429);
  });

  it('stops one visitor after 30 login calls a minute, not the others, and never pictures', async () => {
    upstream.mockImplementation(async () => new Response('{}', { headers: { 'content-type': 'image/png' } }));
    for (let i = 0; i < 30; i++) expect((await call('POST', LOGIN, { body: '{}' })).status).toBe(200);
    expect((await call('POST', LOGIN, { body: '{}' })).status).toBe(429);
    expect((await call('GET', PHOTO)).status).toBe(200);
    expect((await call('POST', LOGIN, { headers: { 'x-forwarded-for': '10.9.9.9' }, body: '{}' })).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(32);
  });

  it('answers 502 when Supabase cannot be reached, passes an empty 204 on, and refuses a huge body', async () => {
    upstream.mockRejectedValueOnce(new Error('timeout'));
    expect((await call('POST', LOGIN, { body: '{}' })).status).toBe(502);
    upstream.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect((await call('POST', '/auth/v1/logout?scope=global')).status).toBe(204);
    expect((await call('POST', LOGIN, { body: 'x'.repeat(20_001) })).status).toBe(413);
  });
});

it('sends stored pictures through the portal and leaves other hosts alone', () => {
  expect(fileUrl(`${SB}${PHOTO}`)).toBe(`/sb${PHOTO}`);
  expect(fileUrl('https://cdn.shopify.com/a.jpg')).toBe('https://cdn.shopify.com/a.jpg');
});
