// The two switches of the website bot through the real server: the founders open a shop, and only then
// does the merchant's own button work. What the chat then does is in web-chat/web-chat.test.ts.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runBillingJob } from '../lib/billing';
import { forgetShops } from '../web-chat/access';
import { FakeDb } from '../test-support/fake-db';

const db = new FakeDb();
const USERS: Record<string, { id: string; email: string; email_confirmed_at: string; user_metadata: object }> = Object.fromEntries(
  ['founder', 'owner', 'staff', 'other'].map((u) => [`jwt.${u}.sig`, { id: `u-${u}`, email: `${u}@x.pk`, email_confirmed_at: '2026-10-13T10:00:00Z', user_metadata: {} }]),
);
vi.mock('../lib/supabase', () => ({
  getServiceClient: () => db.client,
  getAnonClient: () => ({ auth: { getUser: async (t: string) => (USERS[t] ? { data: { user: USERS[t] }, error: null } : { data: { user: null }, error: { message: 'bad' } }) } }),
}));

const ALI = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
let app: FastifyInstance;
beforeAll(async () => { const { buildServer } = await import('../server'); app = await buildServer(); await app.ready(); });
afterAll(() => app.close());
beforeEach(() => {
  db.reset();
  forgetShops();
  db.add('merchants', { id: ALI, business_name: 'Ali Garments', status: 'active', plan: 'pilot', settings: { codEnabled: true } });
  db.add('merchants', { id: OTHER, business_name: 'Other', status: 'active', plan: 'pilot', settings: {} });
  db.add('merchant_users', { id: 'm1', merchant_id: ALI, auth_user_id: 'u-owner', role: 'owner', is_active: true });
  db.add('merchant_users', { id: 'm2', merchant_id: ALI, auth_user_id: 'u-staff', role: 'staff', is_active: true });
  db.add('merchant_users', { id: 'm3', merchant_id: OTHER, auth_user_id: 'u-other', role: 'owner', is_active: true });
  db.add('platform_admins', { id: 'p1', auth_user_id: 'u-founder', email: 'founder@x.pk', is_active: true });
});

const call = (who: string, method: 'GET' | 'PUT' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer jwt.${who}.sig` }, ...(payload ? { payload } : {}) });
const open = (id: string, on = true) => call('founder', 'PUT', `/platform/merchants/${id}/website-bot`, { open: on });
const turnOn = (who: string, sites: unknown[] = ['https://www.Ali.pk/shop']) => call(who, 'PUT', '/admin/website-bot', { enabled: true, sites });
const icon = async (origin: string) => (await app.inject({ method: 'GET', url: `/api/v1/web-chat/${ALI}`, headers: { origin } })).statusCode;
const mine = async (who = 'owner') => (await call(who, 'GET', '/admin/website-bot')).json();
const settings = (id: string) => db.rows('merchants').find((m) => m.id === id)!.settings;

describe('the merchant’s button', () => {
  it('is locked until the founders open the shop, and the server refuses it too', async () => {
    expect(await mine()).toEqual({ view: 'hidden', shopId: ALI, name: 'Ali Garments', plan: 'pilot', unpaid: false, enabled: false, advanceAbove: null, sites: [], products: 0, canEdit: true, asked: false, messages: { used: 0, limit: 3000, extra: 0 }, maxSites: 3 });
    const r = await turnOn('owner');
    expect([r.statusCode, r.json().error]).toEqual([403, { code: 'website_bot_locked', message: 'The website bot comes with Pro. Pro is coming soon' }]);
    // Being on Pro does not open it either: only the founders do.
    db.add('subscriptions', { merchant_id: ALI, plan: 'pro', status: 'active' });
    expect(await mine()).toMatchObject({ view: 'hidden', plan: 'pro' });
    expect((await turnOn('owner')).json().error.message).toBe('Contact Sahulatcart for website bot activation');
    // Nor through the general settings route.
    expect((await call('owner', 'PATCH', '/admin/settings', { settings: { websiteChat: { enabled: true } } })).statusCode).toBe(400);
    expect(settings(ALI)).toEqual({ codEnabled: true });
  });

  it('works for the opened shop only, from the first moment, and keeps the other settings', async () => {
    expect((await open(ALI)).statusCode).toBe(200);
    expect([(await mine()).view, (await mine('other')).view]).toEqual(['open', 'hidden']);
    expect((await turnOn('other')).statusCode).toBe(403);

    expect(await icon('https://ali.pk')).toBe(403); // opened, but the owner has not turned it on
    expect((await turnOn('owner')).json()).toMatchObject({ enabled: true, sites: [{ host: 'ali.pk', name: null, seenAt: null }] });
    expect(settings(ALI)).toEqual({ codEnabled: true, websiteChat: { enabled: true } });
    expect(await icon('https://ali.pk')).toBe(200);

    expect((await call('owner', 'PUT', '/admin/website-bot', { enabled: false, sites: ['ali.pk'] })).statusCode).toBe(200);
    expect(await icon('https://ali.pk')).toBe(403);
  });

  it('two saves at the same moment keep the limit of three websites, and neither undoes the other’s setting', async () => {
    await open(ALI);
    const all = await Promise.all([1, 2, 3, 4].map((n) => call('owner', 'PUT', '/admin/website-bot', { enabled: true, sites: [`a${n}.pk`, `b${n}.pk`, `c${n}.pk`] })));
    expect(all.map((r) => r.statusCode)).toEqual([200, 200, 200, 200]);
    expect(db.rows('website_sites')).toHaveLength(3);
    await Promise.all([
      call('owner', 'PUT', '/admin/website-bot', { enabled: false, sites: ['a4.pk'] }),
      call('owner', 'PATCH', '/admin/settings', { settings: { websiteAdvanceAbove: 500000 } }),
    ]);
    expect(settings(ALI)).toEqual({ codEnabled: true, websiteChat: { enabled: false }, websiteAdvanceAbove: 500000 });
  });

  it('the bot switched off, a suspended shop and a closed one are off on the website at once', async () => {
    const works = () => icon('https://ali.pk');
    await open(ALI);
    await turnOn('owner');
    expect(await works()).toBe(200);
    await call('owner', 'PATCH', '/admin/settings', { settings: { botEnabled: false } });
    expect(await works()).toBe(403);
    settings(ALI).botEnabled = true;
    forgetShops();
    expect(await works()).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/api/v1/platform/merchants/${ALI}/suspend`, headers: { authorization: 'Bearer jwt.founder.sig' }, payload: { reason: 'test' } })).statusCode).toBe(200);
    expect(await works()).toBe(403);
    db.rows('merchants').find((m) => m.id === ALI)!.status = 'active';
    forgetShops();
    // Somebody opens the page in the very moment the founders close the shop: their old answer is not kept.
    await Promise.all([works(), open(ALI, false), works()]);
    expect(await works()).toBe(403);
  });

  it('a page left open since yesterday changes only what was changed on it', async () => {
    await open(ALI);
    await turnOn('owner', ['one.pk']);
    await turnOn('owner', ['one.pk', 'two.pk']); // added on the phone; the computer still knows one
    const hosts = () => db.rows('website_sites').map((s) => s.host).sort();
    const old = (enabled: boolean, sites: string[]) => call('owner', 'PUT', '/admin/website-bot', { enabled, sites, had: ['one.pk'] });
    await old(false, ['one.pk']);
    expect(hosts()).toEqual(['one.pk', 'two.pk']);
    await old(true, ['one.pk', 'three.pk']);
    expect(hosts()).toEqual(['one.pk', 'three.pk', 'two.pk']);
    expect((await old(true, ['one.pk', 'four.pk'])).json().error.message).toBe('A shop can have 3 websites');
    await old(true, []);
    expect(hosts()).toEqual(['three.pk', 'two.pk']);
  });

  it('says how much each website sells; one in the place of another does not take over the wrong products', async () => {
    await open(ALI);
    const add = (id: string, sites: string[] | null, is_active = true) => db.add('products', { id, merchant_id: ALI, name: id, is_active, sites });
    add('polo', ['clothes.pk']); add('boot', ['shoes.pk']); add('cap', null); add('gone', ['shoes.pk'], false);
    const sells = (r: { sites: { host: string; sells: number }[]; products: number }) => [r.products, Object.fromEntries(r.sites.map((s) => [s.host, s.sells]))];
    expect(sells((await turnOn('owner', ['clothes.pk', 'shoes.pk'])).json())).toEqual([3, { 'clothes.pk': 2, 'shoes.pk': 2 }]);
    expect(sells((await turnOn('owner', ['clothes.pk'])).json())).toEqual([3, { 'clothes.pk': 2 }]);
    expect(sells((await turnOn('owner', ['clothes.pk', 'new.pk'])).json())).toEqual([3, { 'clothes.pk': 2, 'new.pk': 1 }]);
    expect(sells((await turnOn('owner', ['shoes.pk'])).json())).toEqual([3, { 'shoes.pk': 2 }]); // back again, with its shoes
  });

  it('staff are told that they cannot change it', async () => {
    await open(ALI);
    expect([(await mine('staff')).canEdit, (await mine()).canEdit]).toEqual([false, true]);
  });

  it.each(['pk', 'www.pk', '-shop.pk', 'com.pk', 'myshopify.com'])('%s is no address of a website', async (site) => {
    await open(ALI);
    expect((await turnOn('owner', [site])).statusCode).toBe(400);
  });

  it.each(['x.com', 'www.olx.com.pk', 'm.me/ali', 'markaz.app', 'amazon.com', 'daraz.com.bd', 't.me/shop', 'whatsapp.com', 'linktr.ee/ali', 'www.sahulatcart.com', 'appadmin-production-0a30.up.railway.app'])('%s is nobody’s own website', async (site) => {
    await open(ALI);
    expect((await turnOn('owner', [site])).statusCode).toBe(400);
  });
  it.each(['relax.com', 'alix.com', 'ali.myshopify.com', 'boxt.me'])('%s is', async (site) => {
    await open(ALI);
    expect((await turnOn('owner', [site])).statusCode).toBe(200);
  });

  it('can be tried on our own test page before the shop has entered a website', async () => {
    await open(ALI);
    expect((await turnOn('owner', [])).statusCode).toBe(200);
    expect([await icon('https://www.sahulatcart.com'), await icon('https://ali.pk')]).toEqual([200, 403]);
  });

  it('is not for staff, and takes only a website address', async () => {
    await open(ALI);
    expect((await turnOn('staff')).statusCode).toBe(403);
    for (const bad of ['my shop', '@ali', 'javascript:alert(1)', 'localhost', '', 5, 'instagram.com/ali', 'https://www.facebook.com/ali', 'daraz.pk/shop/ali']) expect((await turnOn('owner', [bad])).statusCode).toBe(400);
    expect((await call('owner', 'PUT', '/admin/website-bot', { enabled: 'yes', sites: [] })).statusCode).toBe(400);
  });
});

describe('the shop’s websites', () => {
  const set = (who: string, ...sites: string[]) => call(who, 'PUT', '/admin/website-bot', { enabled: true, sites });
  beforeEach(async () => { await open(ALI); await open(OTHER); });

  it('are three at most, and one taken off the list stops at once', async () => {
    expect((await set('owner', 'a.pk', 'b.pk', 'c.pk', 'd.pk')).statusCode).toBe(400);
    expect((await set('owner', 'a.pk', 'b.pk', 'https://www.c.pk')).statusCode).toBe(200);
    expect([await icon('https://a.pk'), await icon('https://www.b.pk'), await icon('https://c.pk'), await icon('https://d.pk')]).toEqual([200, 200, 200, 403]);
    expect((await set('owner', 'a.pk', 'd.pk')).json().sites.map((s: { host: string }) => s.host)).toEqual(['a.pk', 'd.pk']);
    expect([await icon('https://b.pk'), await icon('https://d.pk')]).toEqual([403, 200]);
  });

  it('belong to one shop: a second shop is refused, and keeps what it had', async () => {
    await set('owner', 'a.pk');
    await set('other', 'mine.pk');
    const r = await set('other', 'mine.pk', 'www.a.pk');
    expect([r.statusCode, r.json().error.code]).toEqual([409, 'website_in_use']);
    expect((await mine('other')).sites.map((s: { host: string }) => s.host)).toEqual(['mine.pk']);
    await set('owner'); // given up by the first shop
    expect((await set('other', 'mine.pk', 'a.pk')).statusCode).toBe(200);
  });

  it('show when the line was last seen, but not for a copied line or our test page', async () => {
    await set('owner', 'a.pk', 'b.pk');
    await icon('https://copied.pk');
    await icon('https://www.sahulatcart.com');
    expect((await mine()).sites.map((s: { seenAt: string | null }) => s.seenAt)).toEqual([null, null]);
    await icon('https://www.a.pk');
    await new Promise((r) => setTimeout(r)); // written after the answer
    const [a, b] = (await mine()).sites;
    expect([Date.now() - Date.parse(a.seenAt) < 60_000, b.seenAt]).toEqual([true, null]);
  });

  it('tell the founders when one is added, and not when nothing changed', async () => {
    await set('owner', 'a.pk');
    await set('owner', 'a.pk');
    await set('owner');
    expect(db.rows('platform_notifications').map((n) => [n.kind, n.merchant_id, n.title])).toEqual([['website_added', ALI, 'Ali Garments: website bot added to a.pk']]);
  });
});

describe('what each website sells, and its name', () => {
  const P = [1, 2, 3].map((n) => `aaaaaaaa-0000-4000-8000-00000000000${n}`);
  const FOREIGN = 'bbbbbbbb-0000-4000-8000-000000000001';
  const sell = (who: string, host: string, ids: string[], on: boolean) => call(who, 'PUT', `/admin/website-bot/sites/${host}/products`, { ids, on });
  const soldOn = async () => (await call('owner', 'GET', '/admin/website-bot/products')).json().soldOn;
  beforeEach(async () => {
    await open(ALI);
    await turnOn('owner', ['clothes.pk', 'shoes.pk']);
    for (const id of P) db.add('products', { id, merchant_id: ALI, name: id, sites: null });
    db.add('products', { id: FOREIGN, merchant_id: OTHER, name: 'x', sites: null });
  });

  it('starts with everything on every website, and is changed one website at a time', async () => {
    expect(await soldOn()).toEqual({});
    expect((await sell('owner', 'shoes.pk', P, false)).statusCode).toBe(200);
    expect((await sell('owner', 'shoes.pk', [P[2]!], true)).statusCode).toBe(200);
    expect((await sell('owner', 'clothes.pk', [P[1]!], false)).statusCode).toBe(200);
    // The third is on both again, so it is "everywhere" and would follow to a new website; the second is on none.
    expect(await soldOn()).toEqual({ [P[0]!]: ['clothes.pk'], [P[1]!]: [] });
  });

  it('is only for the shop’s own products and websites, and not for staff', async () => {
    await sell('owner', 'shoes.pk', [FOREIGN], false);
    expect(db.rows('products').find((p) => p.id === FOREIGN)!.sites).toBeNull();
    expect((await sell('owner', 'someone-else.pk', P, false)).statusCode).toBe(404);
    expect((await sell('staff', 'shoes.pk', P, false)).statusCode).toBe(403);
    expect((await sell('owner', 'shoes.pk', [], false)).statusCode).toBe(400);
  });

  it('saves a name per website, and an empty one gives the shop’s name back', async () => {
    const name = (who: string, host: string, n: string) => call(who, 'PATCH', `/admin/website-bot/sites/${host}`, { name: n });
    const names = async () => (await mine()).sites.map((s: { name: string | null }) => s.name);
    expect((await name('owner', 'shoes.pk', '  Ali Shoes ')).statusCode).toBe(200);
    expect(await names()).toEqual([null, 'Ali Shoes']);
    expect([(await name('owner', 'shoes.pk', 'x')).statusCode, (await name('staff', 'shoes.pk', 'Mine')).statusCode, (await name('other', 'shoes.pk', 'Mine')).statusCode]).toEqual([400, 403, 404]);
    await name('owner', 'shoes.pk', '');
    expect(await names()).toEqual([null, null]);
  });
});

describe('the Website page', () => {
  const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const chat = (o: Record<string, unknown> = {}) => db.add('conversations', { merchant_id: ALI, channel: 'website', site: 'clothes.pk', status: 'bot_active', current_state: 'completed', last_message_at: ago(1), window_expires_at: ago(-23), ...o });
  const order = (c: ReturnType<typeof db.add>, number: string, o: Record<string, unknown> = {}) => {
    const row = db.add('orders', { merchant_id: ALI, conversation_id: c.id, order_number: number, status: 'confirmed', payment_method: 'cod', payment_status: 'cod_pending', total: 100000, placed_at: ago(1), created_at: ago(1), delivery_name: 'Ahmed', delivery_phone: '923017654321', ...o });
    db.add('order_items', { merchant_id: ALI, order_id: row.id, name_snapshot: 'Polo', quantity: 2, line_total: row.total });
    return row;
  };
  const report = async (who = 'owner', days = '') => call(who, 'GET', `/admin/website-bot/report${days}`);
  beforeEach(async () => { await open(ALI); await turnOn('owner', ['clothes.pk', 'shoes.pk']); });

  it('counts website chats and orders only: no WhatsApp, no other shop', async () => {
    order(chat(), 'SC-1');
    order(chat({ site: 'shoes.pk' }), 'SC-2', { total: 300000, placed_at: ago(0.5) });
    order(chat({ site: 'shoes.pk' }), 'SC-3', { status: 'cancelled', placed_at: ago(2) });
    chat({ status: 'human_takeover', current_state: 'handoff' });
    db.add('messages', { merchant_id: ALI, conversation_id: db.rows('conversations')[0]!.id, sender: 'agent', body: 'main malik hoon', created_at: ago(1) }); // answered and handed back: not the bot alone
    chat({ current_state: 'greeting', site: null }); // our test page, and nobody asked about buying
    chat({ current_state: 'browsing', last_message_at: ago(30), window_expires_at: ago(6) });
    order(chat({ channel: 'whatsapp', site: null }), 'SC-4', { total: 777700 });
    order(db.add('conversations', { merchant_id: OTHER, channel: 'website', site: 'x.pk', status: 'bot_active', current_state: 'completed', last_message_at: ago(1) }), 'SC-5', { merchant_id: OTHER, total: 888800 });

    const r = (await report()).json();
    expect(r).toMatchObject({
      days: 30, totalOrders: 3, salesRevenue: 400000,
      visitors: { all: 6, byBot: 4 },
      chats: { closed: 2, quiet: 1, lost: 2, open: 0, lostWhy: { handedOver: 1, cancelled: 1 } },
      messages: { used: 0, limit: 3000, extra: 0 },
      topProducts: [{ name: 'Polo', units: 4, revenue: 400000 }],
    });
    expect(r.sites).toEqual([
      { host: 'shoes.pk', chats: 2, orders: 1, sales: 300000 },
      { host: 'clothes.pk', chats: 3, orders: 1, sales: 100000 },
      { host: null, chats: 1, orders: 0, sales: 0 },
    ]);
    expect(r.orders.map((o: { number: string }) => o.number)).toEqual(['SC-2', 'SC-1', 'SC-3']);
    expect(r.orders[0]).toMatchObject({ items: 'Polo x2', name: 'Ahmed', phone: '923017654321', host: 'shoes.pk', total: 300000 });
    expect(JSON.stringify(r)).not.toMatch(/7777|8888/);
  });

  it('the inbox has a list for each channel, so that visitors do not push the WhatsApp buyers off it', async () => {
    chat({ channel: 'whatsapp', site: null, unread_count: 2, last_message_at: ago(400) });
    for (let i = 0; i < 60; i++) chat({ unread_count: i === 0 ? 1 : 0 });
    const list = async (q: string) => (await call('owner', 'GET', `/admin/conversations${q}`)).json();
    const [all, whatsapp, website] = [await list(''), await list('?channel=whatsapp'), await list('?channel=website')];
    expect([all.conversations.length, whatsapp.conversations.length, website.conversations.length]).toEqual([50, 1, 50]);
    expect(whatsapp.unread).toEqual({ whatsapp: 1, website: 1 });
    expect(website.conversations.every((c: { channel: string }) => c.channel === 'website')).toBe(true);
  });

  it('is there for the whole shop once it is open, and in the menu only then', async () => {
    const menu = async (who: string) => (await call(who, 'GET', '/admin/me')).json().websiteBot;
    expect([(await report('staff')).statusCode, (await report('other')).statusCode, await menu('staff'), await menu('other')]).toEqual([200, 403, 'open', 'hidden']);
    await open(ALI, false);
    expect([(await report()).statusCode, await menu('owner')]).toEqual([403, 'hidden']);
  });

  it('offers the same periods as Analytics', async () => {
    expect((await report('owner', '?days=7')).json().series).toHaveLength(7);
    for (const bad of ['90', 'abc', '36500']) expect((await report('owner', `?days=${bad}`)).statusCode).toBe(400);
  });
});

it('the advance rule is an amount, saved with the other settings', async () => {
  const rule = (v: unknown) => call('owner', 'PATCH', '/admin/settings', { settings: { websiteAdvanceAbove: v } });
  expect((await rule(500000)).statusCode).toBe(200);
  expect((await mine()).advanceAbove).toBe(500000);
  for (const bad of [-1, 1.5, '5000']) expect((await rule(bad)).statusCode).toBe(400);
  expect((await rule(null)).statusCode).toBe(200);
  expect((await mine()).advanceAbove).toBeNull();
});

describe('buying extra messages', () => {
  const post = (who: string, url: string, payload: object = {}) => app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { authorization: `Bearer jwt.${who}.sig` }, payload });
  const buy = (who = 'owner') => post(who, '/admin/website-bot/messages');
  const invoices = () => db.rows('invoices');
  beforeEach(async () => { await open(ALI); db.add('subscriptions', { merchant_id: ALI, plan: 'pro', status: 'active', current_period_end: '2027-01-20T00:00:00Z' }); });

  it('is an invoice first; the messages come when a founder marks it paid, once, and the plan stays as it is', async () => {
    expect((await buy()).statusCode).toBe(200);
    expect((await buy()).statusCode).toBe(200); // a second click does not make a second invoice
    expect(invoices()).toHaveLength(1);
    expect(invoices()[0]).toMatchObject({ website_messages: 1000, amount_paisa: 40000, status: 'due' });
    expect((await mine()).messages.extra).toBe(0);

    expect((await post('founder', `/platform/invoices/${invoices()[0]!.id}/paid`)).statusCode).toBe(200);
    expect((await post('founder', `/platform/invoices/${invoices()[0]!.id}/paid`)).statusCode).toBe(409);
    expect((await mine()).messages.extra).toBe(1000);
    expect(db.rows('subscriptions')[0]).toMatchObject({ plan: 'pro', status: 'active', current_period_end: '2027-01-20T00:00:00Z' });
    expect((await call('owner', 'GET', '/admin/billing')).json().website).toEqual({ used: 0, limit: 3000, extra: 1000, pack: { messages: 1000, pricePaisa: 40000 } });
  });

  it('a failed read never takes a pack for the plan’s invoice', async () => {
    await buy();
    const from = db.client.from.bind(db.client);
    let first = true;
    const spy = vi.spyOn(db.client, 'from').mockImplementation(((t: string) => {
      if (t !== 'invoices' || !first) return from(t);
      first = false;
      const broken = { select: () => broken, eq: () => broken, maybeSingle: async () => ({ data: null, error: { message: 'timeout' } }) };
      return broken;
    }) as never);
    expect((await post('founder', `/platform/invoices/${invoices()[0]!.id}/paid`)).statusCode).toBe(500);
    spy.mockRestore();
    expect(invoices()[0]!.status).toBe('due');
    expect(db.rows('subscriptions')[0]!.current_period_end).toBe('2027-01-20T00:00:00Z');
  });

  it('left unpaid, it never stops the shop', async () => {
    await buy();
    await runBillingJob(db.client, new Date('2027-02-10T00:00:00Z')); // the plan's own period is over too, and invoiced
    const plan = invoices().find((i) => !i.website_messages)!;
    plan.status = 'paid';
    db.rows('subscriptions')[0]!.status = 'active';
    await runBillingJob(db.client, new Date('2027-02-10T00:00:00Z'));
    expect(db.rows('subscriptions')[0]!.status).toBe('active');
  });

  it('can be cancelled until the owner says it is paid; a plan’s invoice cannot', async () => {
    await buy();
    const plan = db.add('invoices', { merchant_id: ALI, status: 'due', reference: null, website_messages: null });
    expect((await post('owner', `/admin/invoices/${plan.id}/cancel`)).statusCode).toBe(404);
    expect((await post('other', `/admin/invoices/${invoices()[0]!.id}/cancel`)).statusCode).toBe(404);
    expect((await post('owner', `/admin/invoices/${invoices()[0]!.id}/cancel`)).statusCode).toBe(200);
    expect(invoices().map((i) => i.status)).toEqual(['void', 'due']);
    await buy();
    invoices().at(-1)!.reference = 'TRX 1';
    expect((await post('owner', `/admin/invoices/${invoices().at(-1)!.id}/cancel`)).statusCode).toBe(404);
  });

  it('is not for staff, a shop that is not open, or one that has not paid its plan', async () => {
    expect([(await buy('staff')).statusCode, (await buy('other')).statusCode]).toEqual([403, 403]);
    db.rows('subscriptions')[0]!.status = 'past_due';
    expect((await buy()).statusCode).toBe(409);
    expect(invoices()).toHaveLength(0);
  });
});

describe('the founders’ switches', () => {
  it('belong to the founders, and each change is on record', async () => {
    for (const [method, url] of [['GET', '/platform/website-bot'], ['PUT', '/platform/website-bot'], ['PUT', `/platform/merchants/${ALI}/website-bot`]] as const) {
      expect((await call('owner', method, url, method === 'PUT' ? { on: true, open: true } : undefined)).statusCode).toBe(403);
    }
    await open(ALI);
    await open(ALI, false);
    expect((await open('33333333-3333-4333-8333-333333333333')).statusCode).toBe(404);
    expect(db.rows('audit_log').map((a) => [a.action, a.merchant_id, a.user_id])).toEqual([['website_bot_opened', ALI, 'u-founder'], ['website_bot_closed', ALI, 'u-founder']]);
  });

  it('nobody else knows it exists until the founders show it; then the others see it locked, and nothing opens by that', async () => {
    const sees = async (who: string) => [(await mine(who)).view, (await call(who, 'GET', '/admin/me')).json().websiteBot, (await call(who, 'GET', '/admin/billing')).json().websiteBot];
    const announce = (announced: boolean, who = 'founder') => call(who, 'PUT', '/platform/website-bot', { announced });
    await open(ALI);
    expect([await sees('owner'), await sees('other')]).toEqual([['open', 'open', 'open'], ['hidden', 'hidden', 'hidden']]);
    expect((await announce(true, 'owner')).statusCode).toBe(403);
    expect((await announce(true)).statusCode).toBe(200);
    expect([await sees('owner'), await sees('other')]).toEqual([['open', 'open', 'open'], ['locked', 'locked', 'locked']]);
    expect([(await turnOn('other')).statusCode, (await call('other', 'GET', '/admin/website-bot/report')).statusCode]).toEqual([403, 403]);
    // The other switches keep it as it is, and it keeps them.
    await open(ALI, false);
    await open(ALI);
    await call('founder', 'PUT', '/platform/website-bot', { on: false });
    await call('founder', 'PUT', '/platform/website-bot', { on: true });
    expect((await call('founder', 'GET', '/platform/website-bot')).json()).toMatchObject({ on: true, announced: true, shops: [{ open: true }, { open: false }] });
    await announce(false);
    expect([await sees('owner'), await sees('other')]).toEqual([['open', 'open', 'open'], ['hidden', 'hidden', 'hidden']]);
    expect((await call('founder', 'PUT', '/platform/website-bot', {})).statusCode).toBe(400);
  });

  it('closing a shop, or switching all off, stops a chat that was working at once', async () => {
    await open(ALI);
    await turnOn('owner');
    await open(ALI, false);
    expect(await icon('https://ali.pk')).toBe(403);
    await open(ALI);
    expect(await icon('https://ali.pk')).toBe(200); // the owner's own switch was left as it was

    await call('founder', 'PUT', '/platform/website-bot', { on: false });
    expect(await icon('https://ali.pk')).toBe(403);
    // Opening another shop meanwhile must not switch everything back on.
    await open(OTHER);
    expect((await call('founder', 'GET', '/platform/website-bot')).json()).toEqual({ on: false, announced: false, shops: [
      { id: ALI, name: 'Ali Garments', open: true, plan: 'pilot', unpaid: false, sites: [{ host: 'ali.pk', seenAt: expect.any(String) }] },
      { id: OTHER, name: 'Other', open: true, plan: 'pilot', unpaid: false, sites: [] },
    ] });
    expect(await icon('https://ali.pk')).toBe(403);
    await call('founder', 'PUT', '/platform/website-bot', { on: true });
    expect(await icon('https://ali.pk')).toBe(200);
  });

  it('every shop is on the list, open or not, and two opened at the same moment both stay open', async () => {
    const list = async () => (await call('founder', 'GET', '/platform/website-bot')).json().shops.map((s: { name: string; open: boolean }) => [s.name, s.open]);
    expect(await list()).toEqual([['Ali Garments', false], ['Other', false]]);
    await Promise.all([open(ALI), open(OTHER)]);
    expect(await list()).toEqual([['Ali Garments', true], ['Other', true]]);
  });

  it('the shop’s page in the console shows both', async () => {
    await open(ALI);
    db.add('subscriptions', { merchant_id: ALI, plan: 'basic', status: 'past_due' });
    const { websiteBot } = (await call('founder', 'GET', `/platform/merchants/${ALI}`)).json();
    expect(websiteBot).toEqual({ on: true, open: true, plan: 'basic', unpaid: true, sites: [], messages: { used: 0, limit: 3000, extra: 0 } });
  });
});
