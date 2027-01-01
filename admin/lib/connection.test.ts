import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ accessToken: async () => 'jwt', getSupabase: async () => ({}) }));

// The module remembers how the last request ended, so every test starts with a fresh one.
let net: typeof import('./connection');
let client: typeof import('./api');
const fetches = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const never = () => new Promise<Response>(() => {});
const after = (ms: number, r: () => Response) => new Promise<Response>((done) => setTimeout(() => done(r()), ms));
/** The portal's smallest page answers `probe`, everything else `rest`. */
const answers = (probe: () => Promise<Response>, rest: () => Promise<Response>) => fetches.mockImplementation((url) => (url === '/healthz' ? probe() : rest()));
const ok = () => Response.json({ n: 1 });
const probes = () => fetches.mock.calls.filter(([u]) => u === '/healthz').length;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  fetches.mockReset();
  vi.stubGlobal('fetch', fetches);
  net = await import('./connection');
  client = await import('./api');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('slow internet is named, and only when it is the internet', () => {
  it('says so when the answer and the smallest page are both late, and stops after the answer', async () => {
    answers(never, () => after(6_000, ok));
    const r = client.api('/api/v1/admin/orders');
    await vi.advanceTimersByTimeAsync(3_900);
    expect(net.connection()).toBe('ok');
    await vi.advanceTimersByTimeAsync(200);
    expect(net.connection()).toBe('slow');
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await r).status).toBe(200);
    expect(net.connection()).toBe('slow'); // long enough to read
    await vi.advanceTimersByTimeAsync(3_000);
    expect(net.connection()).toBe('ok');
  });
  it('does not blink between the requests of one page, and the badge in the menu keeps nobody waiting', async () => {
    answers(never, () => after(5_000, ok));
    const seen: string[] = [];
    const look = async (ms: number) => { for (let i = 0; i < ms / 100; i++) { await vi.advanceTimersByTimeAsync(100); if (seen.at(-1) !== net.connection()) seen.push(net.connection()); } };
    const arrived = net.waiting();
    await look(5_000);
    const page = client.api('/api/v1/admin/orders/1');
    arrived();
    await look(4_900);
    void client.api('/api/v1/admin/notifications?count=1', { priority: 'low' });
    await look(8_000);
    await page;
    expect(seen).toEqual(['ok', 'slow', 'ok']);
  });
  it('never blames the internet for our slow server', async () => {
    answers(() => after(150, ok), () => after(20_000, ok));
    const seen = new Set<string>();
    void client.api('/api/v1/admin/orders');
    for (let i = 0; i < 250; i++) { await vi.advanceTimersByTimeAsync(100); seen.add(net.connection()); }
    expect([...seen]).toEqual(['ok']);
    expect(probes()).toBeGreaterThan(3);
  });
  it('a quick answer asks nothing', async () => {
    answers(never, () => after(900, ok));
    void client.api('/api/v1/admin/orders');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(probes()).toBe(0);
  });
  it('a page that asks for news by itself says nothing to somebody who is not waiting', async () => {
    answers(never, never);
    await vi.advanceTimersByTimeAsync(11_000);
    void client.api('/api/v1/admin/notifications?count=1');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(net.connection()).toBe('ok');
    net.userActed();
    void client.api('/api/v1/admin/orders');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(net.connection()).toBe('slow');
  });
  it('four late requests share one look, and a page without an answer does not ask for ever', async () => {
    answers(() => after(150, ok), never);
    for (const p of ['a', 'b', 'c', 'd']) void client.api(`/api/${p}`);
    await vi.advanceTimersByTimeAsync(3_500);
    expect(probes()).toBe(1);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(probes()).toBe(10);
  });
});

describe('no answer at all', () => {
  const dropped = () => Promise.reject(new TypeError('Failed to fetch'));
  const code = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;

  it('a request that does not get out is the internet; a backend that does not answer is us', async () => {
    answers(dropped, dropped);
    expect(await code(await client.api('/api/v1/admin/orders', { method: 'POST' }))).toBe('OFFLINE');
    expect(net.connection()).toBe('offline');
    answers(dropped, async () => Response.json({ error: { code: 'PROXY', message: 'x' } }, { status: 502 }));
    await client.api('/api/v1/admin/orders');
    expect(net.connection()).toBe('server');
    answers(dropped, async () => ok());
    await client.api('/api/v1/admin/orders');
    expect(net.connection()).toBe('ok');
  });
  it('a failure of our own code or answer is not blamed on the internet', async () => {
    answers(dropped, () => Promise.reject(new Error('config: 502')));
    expect(await code(await client.api('/api/v1/admin/orders'))).toBe('PROXY');
    expect(net.connection()).toBe('server');
  });
  it('a click while the internet is gone keeps the portal, and opens the page once it is back', async () => {
    answers(dropped, dropped);
    const stop = net.keepAskingForPages();
    const page = fetch('/orders/1?_rsc=x', { headers: { RSC: '1' } });
    const prefetch = fetch('/orders?_rsc=x', { headers: { RSC: '1', 'Next-Router-Prefetch': '1' } }).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(net.connection()).toBe('offline');
    expect(await prefetch).toBe('Failed to fetch'); // nobody waits for it, so it fails as before
    answers(dropped, async () => ok());
    await vi.advanceTimersByTimeAsync(3_000);
    expect((await page).status).toBe(200);
    expect(net.connection()).toBe('ok');
    stop();
    expect(globalThis.fetch).toBe(fetches);
  });
  it('a read comes by itself once the internet is back; a write is never sent twice', async () => {
    answers(dropped, dropped);
    const read = client.apiJson<{ n: number }>('/api/v1/admin/orders/1');
    const write = client.apiJson('/api/v1/admin/orders/1/cancel', { method: 'POST' }).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(7_000);
    answers(dropped, async () => ok());
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await read).toEqual({ n: 1 });
    expect(await write).toMatch(/internet connection dropped/);
    expect(fetches.mock.calls.filter(([u]) => u.endsWith('/cancel'))).toHaveLength(1);
  });
});
