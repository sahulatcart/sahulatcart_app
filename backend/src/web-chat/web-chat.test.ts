// The website chat through the real server: HTTP in, replies and database rows out. The model is the
// shared stand-in. The WhatsApp client is the real one, because the switch to the website is in it;
// nothing here may reach the network.
import type { FastifyInstance } from 'fastify';
import { WEBSITE_MESSAGES_PER_MONTH } from '@app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { conversationsThisMonth } from '../lib/billing';
import { bucketFor } from '../lib/rate-limit';
import { turnPrompt } from '../llm/prompts';
import { FakeDb } from '../test-support/fake-db';
import { h, resetMocks, type Script } from '../test-support/flow-mocks';
import { forgetShops } from './access';
import type { WebMessage } from './channel';
import { websiteMessages } from './messages';
import * as R from './routes';
const { LIMITS } = R; const isJpeg = (R as any).isJpeg ?? (() => true);

const db = new FakeDb();
vi.mock('../llm', async (orig) => (await import('../test-support/flow-mocks')).llm(await orig<typeof import('../llm')>()));
vi.mock('../lib/supabase', () => ({
  getServiceClient: () => db.client,
  getAnonClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u-owner', email: 'owner@ali.pk', user_metadata: {} } }, error: null }) } }),
}));

const ALI = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const SITE = 'https://www.ali.pk';
const KEY = 'a'.repeat(64);
const OWNER = { authorization: 'Bearer jwt.owner.sig' };
/** The start of a real JPEG: 640 by 480 pixels. */
const PICTURE = Buffer.concat([Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0001108', 'hex'), Buffer.from([1, 224, 2, 128]), Buffer.alloc(200, 7)]);
const ADDRESS = { name: 'Ahmed', address: 'House 5', area: 'Johar Town', city: 'Lahore' };

let app: FastifyInstance;
let key: string;
let after: string | undefined;
let seq = 0;
/** An internet address of its own per test: answers are counted per address, over all chats. */
let ip = '';
let ips = 0;
/** The fake database has its own clock, one second a row; "now" follows it. */
const tick = () => { const at = db.add('clock', {}).created_at as string; vi.setSystemTime(new Date(at)); };

const post = (payload: Record<string, unknown>, o: { shop?: string; origin?: string; key?: string; ip?: string; site?: string } = {}) => {
  tick();
  return app.inject({ method: 'POST', url: `/api/v1/web-chat/${o.shop ?? ALI}/messages`, headers: { origin: o.origin ?? SITE, 'x-visitor': o.key ?? key, 'x-forwarded-for': o.ip ?? ip, ...(o.site ? { 'x-site': o.site } : {}) }, payload: { id: `message-${++seq}`, ...payload } });
};
const read = (o: { shop?: string; origin?: string; key?: string } = {}) =>
  app.inject({ method: 'GET', url: `/api/v1/web-chat/${o.shop ?? ALI}/messages`, headers: { origin: o.origin ?? SITE, 'x-visitor': o.key ?? key } });

/** One visitor message; the last thing the shop said back. */
async function say(text: string, script: Script = {}, extra: Record<string, unknown> = {}): Promise<WebMessage> {
  h.next = script;
  const r = await post({ text, ...(after ? { after } : {}), ...extra });
  expect(r.statusCode).toBe(200);
  const { messages } = r.json() as { messages: WebMessage[] };
  after = messages.at(-1)!.at || after;
  return messages.at(-1)!;
}
/** As far as the read-back, whose buttons place the order. */
async function readBack(): Promise<WebMessage> {
  await say('polo kitne ki hai', { kind: 'shopping', shop: 'price', productQuery: 'polo' });
  await say('theek hai', { kind: 'shopping', shop: 'order' });
  return say('Ahmed, House 5, Johar Town Lahore, 0301-7654321', { kind: 'shopping', delivery: { ...ADDRESS, phone: '0301-7654321' } });
}
const shopRow = (id: string) => db.rows('merchants').find((m) => m.id === id)!;
const founders = (value: unknown) => { db.rows('platform_settings')[0]!.value = value; forgetShops(); };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-01T00:00:00Z') });
  vi.stubGlobal('fetch', () => { throw new Error('nothing here may reach the network'); });
  const { buildServer } = await import('../server');
  app = await buildServer();
  await app.ready();
});
afterAll(async () => { await app.close(); vi.unstubAllGlobals(); vi.useRealTimers(); });

beforeEach(() => {
  db.reset();
  resetMocks();
  forgetShops();
  key = KEY;
  after = undefined;
  ip = `203.0.113.${++ips}`;
  for (const [id, name, site] of [[ALI, 'Ali Garments', 'ali.pk'], [OTHER, 'Other', 'other.pk']] as const) {
    db.add('merchants', { id, business_name: name, status: 'active', bot_persona: {}, settings: { defaultDeliveryCharge: 20000, upsellEnabled: false, websiteChat: { enabled: true } }, negotiation_defaults: { maxDiscountPct: 20 } });
    db.add('website_sites', { host: site, merchant_id: id, last_seen_at: null });
  }
  db.add('platform_settings', { key: 'website_chat', value: { on: true, shops: [ALI, OTHER] } });
  db.add('merchant_users', { id: 'member-1', merchant_id: ALI, auth_user_id: 'u-owner', role: 'owner', is_active: true, email: 'owner@ali.pk' });
  db.add('products', { id: 'polo', merchant_id: ALI, name: 'Polo Shirt', price: 250000, cost: null, negotiable: true, max_discount_pct: null, min_price: null, stock: 5, track_stock: true, is_active: true, description: null, attributes: {}, images: ['ali/polo/a.jpg'] });
  db.storage = { from: (bucket: string) => ({
    upload: async () => ({ error: null }),
    createSignedUrl: async (file: string) => ({ data: { signedUrl: `https://supabase.test.invalid/storage/v1/object/sign/${bucket}/${file}?token=t` } }),
    remove: async () => ({ data: [], error: null }),
  }) } as unknown as typeof db.storage;
});

describe('who may use it', () => {
  const icon = (id: string = ALI, origin: string | undefined = SITE) => app.inject({ method: 'GET', url: `/api/v1/web-chat/${id}`, headers: origin ? { origin } : {} });

  it('answers on the website the shop entered, with or without www, and nowhere else', async () => {
    for (const origin of [SITE, 'https://ali.pk']) {
      const r = await icon(ALI, origin);
      expect([r.statusCode, r.json(), r.headers['access-control-allow-origin']]).toEqual([200, { name: 'Ali Garments' }, origin]);
    }
    for (const origin of ['https://copycat.pk', 'https://ali.pk.copycat.pk', 'null', '']) expect((await icon(ALI, origin)).statusCode).toBe(403);
    expect((await icon('constructor')).statusCode).toBe(403);
    // The browser shows a page a refusal only with these; without them the chat box could not say that the chat is closed.
    expect((await icon(ALI, 'https://copycat.pk')).headers['access-control-allow-origin']).toBe('https://copycat.pk');
    founders({ on: false, shops: [] });
    expect((await app.inject({ method: 'OPTIONS', url: `/api/v1/web-chat/${ALI}/messages`, headers: { origin: SITE } })).statusCode).toBe(204);
  });

  it.each([
    ['the founders switched it off for everyone', () => founders({ on: false, shops: [ALI] })],
    ['the founders have not opened it for this shop', () => founders({ on: true, shops: [OTHER] })],
    ['the setting is missing', () => { db.rows('platform_settings').length = 0; }],
    ['the merchant switched it off', () => { shopRow(ALI).settings.websiteChat.enabled = false; }],
    ['the merchant never switched it on', () => { delete shopRow(ALI).settings.websiteChat; }],
    ['the bot is off', () => { shopRow(ALI).settings.botEnabled = false; }],
    ['the shop is suspended', () => { shopRow(ALI).status = 'suspended'; }],
    ['the shop has not paid', () => { db.add('subscriptions', { merchant_id: ALI, plan: 'pro', status: 'past_due' }); }],
    ['the owner took the website off the list', () => { db.rows('website_sites').length = 0; }],
  ])('there is no chat when %s', async (_why, change) => {
    change();
    forgetShops();
    expect((await icon()).statusCode).toBe(403);
    expect((await post({ text: 'salam' })).statusCode).toBe(403);
    expect(db.rows('customers')).toHaveLength(0);
  });
});

describe('an order from the website', () => {
  it('asks for a real mobile number before anything can be confirmed', async () => {
    const quote = await say('polo kitne ki hai', { kind: 'shopping', shop: 'price', productQuery: 'polo' });
    expect(quote.text).toContain('2500');
    expect(quote.image).toBe('https://appadmin-production-0a30.up.railway.app/sb/storage/v1/object/public/product-images/ali/polo/a.jpg');
    expect((await say('theek hai', { kind: 'shopping', shop: 'order' })).text).toContain('mobile number');
    expect((await say('Ahmed, House 5, Johar Town Lahore', { kind: 'shopping', delivery: ADDRESS })).text).toContain('0300 1234567');
    expect((await say('12345', { kind: 'shopping', delivery: { phone: '12345' } })).text).toContain('0300 1234567');
    expect(db.rows('orders')).toHaveLength(0);

    const back = await say('0301-7654321', { kind: 'shopping', delivery: { phone: '0301-7654321' } });
    expect(back.text).toContain('Mobile: 0301 7654321');
    expect(back.text).toContain('Payment: Cash on Delivery');
    expect(back.text).not.toContain('[Confirm'); // the list of buttons is for the inbox, not for the visitor
    expect(back.buttons!.map((b) => b.title)).toEqual(['Confirm', 'Change karo']);
    expect(db.rows('orders')[0]!.status).toBe('draft');

    const done = await say('Confirm', {}, { buttonId: back.buttons![0]!.id });
    expect(done.text).toContain('confirm');
    expect(done.file).toEqual({ name: 'Order-SC-1001.pdf', url: expect.stringMatching(/^https:\/\/appadmin-production-0a30\.up\.railway\.app\/sb\/storage\/v1\/object\/sign\/order-slips\/11111111-.+\.pdf\?token=t$/) });
    expect(db.rows('orders')[0]).toMatchObject({ status: 'confirmed', payment_method: 'cod', delivery_phone: '923017654321', total: 270000 });
    expect(db.rows('products')[0]!.stock).toBe(4);
    expect(db.rows('conversations')[0]).toMatchObject({ channel: 'website', merchant_id: ALI });
  });

  it.each(['3017654321', '۰۳۰۱۷۶۵۴۳۲۱', '+92 301 7654321'])('takes the mobile number as %s, and says when it is not one', async (typed) => {
    await say('polo kitne ki hai', { kind: 'shopping', shop: 'price', productQuery: 'polo' });
    await say('theek hai', { kind: 'shopping', shop: 'order' });
    expect((await say('Ahmed, House 5, Johar Town Lahore, 0301-765', { kind: 'shopping', delivery: { ...ADDRESS, phone: '0301-765' } })).text).toBe('Ye mobile number sahi nahi lag raha. Pakistani number bhej dein, jaise 0300 1234567.');
    expect((await say(typed, { kind: 'shopping', delivery: { phone: typed } })).text).toContain('Mobile: 0301 7654321');
  });

  it('a corrected address with a wrong number does not leave the old address to be confirmed', async () => {
    await readBack();
    expect((await say('address House 9, Model Town aur number 12345', { kind: 'shopping', delivery: { address: 'House 9', area: 'Model Town', phone: '12345' } })).text).toContain('sahi nahi lag raha');
    await say('ok');
    expect(db.rows('orders')).toHaveLength(0);
    expect((await say('0301-7654321', { kind: 'shopping', delivery: { phone: '0301-7654321' } })).text).toMatch(/House 9, Model Town/);
  });

  it('after the owner hands the chat back, a yes to what the owner offered does not place the order at the bot’s price', async () => {
    await readBack();
    const chat = db.rows('conversations')[0]!;
    const act = (what: string) => { tick(); return app.inject({ method: 'POST', url: `/api/v1/admin/conversations/${chat.id}/${what}`, headers: OWNER, payload: { text: 'Main 2000 mein de deta hoon. Theek hai?' } }); };
    await act('takeover');
    await act('send');
    await say('haan');
    await act('release');
    expect((await say('ok')).text).toContain('Total: Rs 2700');
    expect(db.rows('orders')[0]!.status).toBe('draft');
    expect((await say('haan')).text).toContain('SC-1001 confirm');
  });

  it('a second "haan", written before the bot had answered the first, places nothing', async () => {
    await readBack();
    const seen = after;
    db.add('orders', { merchant_id: ALI, customer_id: db.rows('customers')[0]!.id, conversation_id: db.rows('conversations')[0]!.id, order_number: 'SC-0900', status: 'confirmed', payment_method: 'cod', payment_status: 'cod_pending', total: 1000, placed_at: '2026-08-01T00:00:00Z' });
    await say('SC-0900 cancel kar do', { kind: 'order', orderRequest: 'cancel' });
    const asked = after;
    expect((await say('haan', {}, { seen: asked })).text).toMatch(/SC-0900 cancel kar diya[^]*Polo Shirt x1/);
    expect((await say('haan', {}, { seen: asked })).text).toContain('Polo Shirt x1'); // read back again
    expect(db.rows('orders').filter((o) => o.order_number === 'SC-1001')).toHaveLength(0);
    expect(seen).not.toBe(asked);
    expect((await say('haan', {}, { seen: after })).text).toContain('SC-1001 confirm');
  });

  it('an address with a # in it keeps the mobile number', async () => {
    await say('polo kitne ki hai', { kind: 'shopping', shop: 'price', productQuery: 'polo' });
    await say('theek hai', { kind: 'shopping', shop: 'order' });
    const address = { name: 'Usman', address: 'Flat #504, Askari 10', area: 'Askari', city: 'Lahore', phone: '0333-1112223' };
    expect((await say('Usman, Flat #504, Askari 10, Lahore, 0333-1112223', { kind: 'shopping', delivery: address })).text).toContain('Mobile: 0333 1112223');
    expect((await say('naya pata SC 12 commercial area, House #950, number 0345-7654321', { kind: 'shopping', orderRequest: 'change', delivery: { address: 'SC 12 commercial area, House #950', phone: '0345-7654321' } })).text).toMatch(/House #950[^]*Mobile: 0345 7654321/);
  });

  it('a corrected mobile number is read back again before anything is placed, with a yes or with a payment method', async () => {
    await readBack();
    const again = await say('haan, number 0345 1112223 hai', { kind: 'shopping', answer: 'yes', delivery: { phone: '0345 1112223' } });
    expect(again.text).toContain('Mobile: 0345 1112223');
    expect(db.rows('orders').every((o) => o.status === 'draft')).toBe(true);
    await say('Confirm', {}, { buttonId: again.buttons![0]!.id });
    expect(db.rows('orders').find((o) => o.status === 'confirmed')!.delivery_phone).toBe('923451112223');
  });

  it('gives the visitor in the inbox the name they gave for the delivery, once', async () => {
    await say('salam', { kind: 'greeting', reply: 'Walaikum salam!' });
    expect(db.rows('customers')[0]!.name).toBe('Website visitor');
    await readBack();
    expect(db.rows('customers')[0]!.name).toBe('Ahmed');
    db.rows('customers')[0]!.name = 'Ahmed bhai (regular)'; // the owner's own word for them stays
    await say('naam Ali likh dein', { kind: 'shopping', delivery: { name: 'Ali' } });
    expect(db.rows('customers')[0]!.name).toBe('Ahmed bhai (regular)');
  });

  it('uses no WhatsApp message, but its own messages and AI calls are counted', async () => {
    await readBack();
    expect(db.rows('message_usage')).toHaveLength(1);
    expect(db.rows('message_usage')[0]).toMatchObject({ merchant_id: ALI, phone_number_id: `web:${ALI}`, outbound_count: 0, inbound_count: 3 });
    expect(db.rows('message_usage')[0]!.llm_calls).toBeGreaterThan(0);
    expect(await conversationsThisMonth(db.client, ALI)).toBe(0);
    expect(await websiteMessages(db.client, ALI)).toEqual({ used: 3, limit: 3000, extra: 0 });
  });

  it('hands the chat to the owner when the shop has no way to be paid', async () => {
    shopRow(ALI).settings.codEnabled = false;
    await readBack();
    expect(db.rows('conversations')[0]!.status).toBe('human_takeover');
    expect(db.rows('notifications').at(-1)!.body).toContain('No payment method');
  });

  it('"stop" does not silence the bot for good', async () => {
    await say('stop', { kind: 'other', reply: 'Theek hai.' });
    expect(db.rows('customers')[0]!.wa_opt_in_status).toBeUndefined();
    expect((await say('polo kitne ki hai', { kind: 'shopping', shop: 'price', productQuery: 'polo' })).text).toContain('2500');
  });

  it('the visitor sees the owner’s replies and what happens to the order', async () => {
    const back = await readBack();
    await say('Confirm', {}, { buttonId: back.buttons![0]!.id });
    const chat = db.rows('conversations')[0]!;
    const owner = (method: 'POST', url: string, payload: Record<string, unknown> = {}) => { tick(); return app.inject({ method, url: `/api/v1/admin${url}`, headers: OWNER, payload }); };

    chat.window_expires_at = '2026-08-01T00:00:00Z'; // WhatsApp's 24-hour rule is not the website's
    expect((await owner('POST', `/conversations/${chat.id}/takeover`)).statusCode).toBe(200);
    expect((await owner('POST', `/conversations/${chat.id}/send`, { text: 'Main malik baat kar raha hoon' })).json()).toEqual({ ok: true, delivered: true });
    const seen = (await read()).json() as { messages: WebMessage[]; live: boolean };
    expect(seen.live).toBe(true);
    expect(seen.messages.at(-1)).toMatchObject({ from: 'shop', text: 'Main malik baat kar raha hoon' });

    const id = db.rows('orders')[0]!.id;
    await owner('POST', `/orders/${id}/preparing`);
    expect((await owner('POST', `/orders/${id}/dispatched`, { courier: 'TCS' })).statusCode).toBe(200);
    expect(((await read()).json() as { messages: WebMessage[] }).messages.at(-1)!.text).toContain('SC-1001');
    expect(db.rows('orders')[0]!.pending_buyer_notice ?? null).toBeNull();
  });
});

describe('paying in advance', () => {
  const JPEG = PICTURE.toString('base64');
  const picture = (image = JPEG, o: { key?: string; origin?: string; id?: string } = {}) => {
    tick();
    return app.inject({ method: 'POST', url: `/api/v1/web-chat/${ALI}/proof`, headers: { origin: o.origin ?? SITE, 'x-visitor': o.key ?? key }, payload: { id: o.id ?? `picture-${++seq}`, image } });
  };
  const order = () => db.rows('orders')[0]!;
  const owner = (url: string) => { tick(); return app.inject({ method: 'POST', url: `/api/v1/admin${url}`, headers: OWNER, payload: {} }); };
  const above = (paisa: number | null) => { shopRow(ALI).settings.websiteAdvanceAbove = paisa; };
  const uploads: { file: string; type: string }[] = [];
  beforeEach(() => {
    uploads.length = 0;
    const { from } = db.storage as unknown as { from: (b: string) => object };
    db.storage = { from: (b: string) => ({ ...from(b), upload: async (file: string, _d: Buffer, o: { contentType: string }) => { uploads.push({ file: `${b}/${file}`, type: o.contentType }); return { error: null }; } }) } as unknown as typeof db.storage;
    db.add('bank_accounts', { merchant_id: ALI, bank_name: 'Meezan Bank', account_title: 'Ali', account_number: '0101-555', is_default: true, is_active: true });
  });
  /** As far as "send the screenshot". */
  async function toBank(): Promise<WebMessage> {
    const back = await readBack();
    expect(back.buttons!.map((b) => b.title)).toEqual(['Cash on Delivery', 'Bank Transfer']);
    return say('Bank Transfer', {}, { buttonId: back.buttons![1]!.id });
  }

  it('the customer chooses it, sends the screenshot, and only the owner’s check makes it paid', async () => {
    const details = await toBank();
    expect(details.text).toMatch(/Meezan Bank[^]*0101-555[^]*screenshot/);
    expect(order()).toMatchObject({ status: 'awaiting_payment', payment_method: 'bank_transfer' });
    expect((await read()).json().proof).toBe('SC-1001');

    h.reads = 0;
    const r = await picture();
    expect(r.statusCode).toBe(200);
    expect(r.json().messages.slice(-2).map((m: WebMessage) => [m.from, m.text])).toEqual([['visitor', 'Payment screenshot'], ['shop', 'Order SC-1001: Screenshot mil gaya, verify kar ke abhi confirm karte hain.']]);
    expect(r.json().proof).toBe(false); // arrived: nothing more to send
    expect(h.reads).toBe(0);
    expect(uploads.filter((u) => u.type === 'image/jpeg')).toHaveLength(1);
    expect(uploads.at(-1)!.file).toMatch(new RegExp(`^payment-screenshots/${ALI}/`));
    expect(order()).toMatchObject({ status: 'awaiting_payment', payment_status: 'claimed' });
    expect(db.rows('notifications').at(-1)!.type).toBe('payment_claim');

    expect((await owner(`/orders/${order().id}/payment/verify`)).statusCode).toBe(200);
    expect(order().status).toBe('paid');
    const told = ((await read()).json().messages as WebMessage[]).at(-1)!;
    expect(told.text).toContain('SC-1001');
    expect(told.file).toMatchObject({ name: 'Order-SC-1001.pdf', url: expect.stringContaining('/sb/storage/v1/object/sign/order-slips/') }); // the receipt, as on WhatsApp
  });

  it('takes a picture only while an order waits for one, once each, and nothing that is not a picture', async () => {
    expect((await picture()).json().messages[0].text).toContain('koi order payment ke intezar mein nahi');
    await say('salam', { kind: 'greeting', reply: '' });
    expect((await picture()).json().messages[0].text).toContain('koi order payment ke intezar mein nahi');
    after = undefined;
    await toBank();
    for (const bad of [Buffer.from('<html><script>alert(1)</script>'.padEnd(200)).toString('base64'), Buffer.from('%PDF-1.4'.padEnd(200)).toString('base64'), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('<html>'.padEnd(200))]).toString('base64'), 'x']) expect((await picture(bad)).statusCode).toBe(400);
    expect((await picture(JPEG, { origin: 'https://copycat.pk' })).statusCode).toBe(403);
    expect((await picture(JPEG, { key: 'b'.repeat(64) })).json().messages[0].text).toContain('koi order'); // another visitor
    expect(db.rows('payment_claims')).toHaveLength(0);
    await picture(JPEG, { id: 'same-picture' });
    await picture(JPEG, { id: 'same-picture' });
    expect(db.rows('payment_claims')).toHaveLength(1);
  });

  it('with two unpaid orders each gets its own screenshot', async () => {
    await toBank();
    after = undefined;
    const details = await toBank();
    expect(details.text).toContain('0101-555');
    expect((await picture()).json().proof).toBe('SC-1001'); // the newer one's arrived: one more to go
    expect((await picture()).json().proof).toBe(false);
    expect(db.rows('orders').filter((o) => o.payment_status === 'claimed')).toHaveLength(2);
  });

  it('a screenshot that cannot be filed goes to the owner, not to nobody', async () => {
    await toBank();
    db.rows('payments').length = 0;
    expect((await picture()).json().messages.at(-1).text).toContain('malik');
    expect(db.rows('conversations')[0]!.status).toBe('human_takeover');
    expect(db.rows('notifications').at(-1)!.body).toContain('no payment record');
  });

  it('when the chat is off, the owner is told to call instead of "sent"', async () => {
    await toBank();
    await picture();
    shopRow(ALI).settings.websiteChat.enabled = false;
    forgetShops();
    await owner(`/orders/${order().id}/payment/verify`);
    expect(db.rows('notifications').at(-1)).toMatchObject({ title: 'Please call the buyer: order SC-1001', body: expect.stringContaining('923017654321') });
    const chat = db.rows('conversations')[0]!;
    const reply = await app.inject({ method: 'POST', url: `/api/v1/admin/conversations/${chat.id}/send`, headers: OWNER, payload: { text: 'salam' } });
    expect([reply.statusCode, reply.json().error.code]).toEqual([409, 'WEBSITE_OFF']);
  });

  it('asks again when the owner refuses the screenshot', async () => {
    await toBank();
    await picture();
    expect((await owner(`/orders/${order().id}/payment/reject`)).statusCode).toBe(200);
    expect(order().status).toBe('awaiting_payment');
    expect(((await read()).json().messages as WebMessage[]).at(-1)!.text).toBe('Maazrat, order SC-1001 ka payment screenshot verify nahi ho saka. Baraye meharbani sahi screenshot yahan bhej dein. 24 ghante mein na aaya to order cancel ho jaye ga.');
    expect((await read()).json().proof).toBe('SC-1001');
  });

  it('a screenshot sent while the bot’s Cash on Delivery question is open stops the switch', async () => {
    await toBank();
    expect((await say('COD kar dein', { kind: 'order', payment: 'cod' })).text).toContain('Cash on Delivery par kar doon');
    await picture();
    expect((await say('haan', {})).text).toContain('Screenshot mil chuka hai');
    expect(order()).toMatchObject({ status: 'awaiting_payment', payment_method: 'bank_transfer', payment_status: 'claimed' });
    expect((await owner(`/orders/${order().id}/payment/verify`)).statusCode).toBe(200);
  });

  it('a screenshot that arrives just as the owner cancels is not "being verified": the owner hears of it', async () => {
    await toBank();
    const { from } = db.storage as unknown as { from: (b: string) => { upload: (...a: unknown[]) => Promise<unknown> } };
    db.storage = { from: (b: string) => ({ ...from(b), upload: async (...a: unknown[]) => { order().status = 'cancelled'; return from(b).upload(...a); } }) } as unknown as typeof db.storage;
    expect((await picture()).json().messages.at(-1).text).toContain('malik');
    expect(order().payment_status).toBe('unpaid');
    expect(db.rows('payment_claims')[0]!.status).toBe('rejected');
    expect(db.rows('notifications').at(-1)!.body).toContain('check whether the customer has paid');
  });

  it('an order cancelled after its screenshot leaves no "payment to check"', async () => {
    await toBank();
    await picture();
    const toCheck = async () => (await app.inject({ method: 'GET', url: '/api/v1/admin/dashboard', headers: OWNER })).json();
    expect(await toCheck()).toMatchObject({ pendingPayments: 1, queue: { payments: [{ order_number: 'SC-1001' }] } });
    await owner(`/orders/${order().id}/cancel`);
    expect(order().status).toBe('cancelled');
    expect(await toCheck()).toMatchObject({ pendingPayments: 0, queue: { payments: [] } });
  });

  it('the account is shown again when the message with it was lost, when the status is asked, and on request', async () => {
    const back = await readBack();
    const yes = { id: 'the-same-yes', text: 'Bank Transfer', buttonId: back.buttons![1]!.id };
    db.broken.add('insert messages');
    db.rows('messages'); // the visitor's own message is saved, the answer is not
    const { client } = db;
    let inserts = 0;
    const real = client.from.bind(client);
    db.broken.clear();
    const spy = vi.spyOn(db, 'from').mockImplementation((table: string) => {
      if (table !== 'messages') return real(table) as unknown as ReturnType<typeof db.from>;
      const q = real(table) as unknown as ReturnType<typeof db.from>;
      const insert = q.insert.bind(q);
      q.insert = (row) => { if (++inserts === 2) db.broken.add('insert messages'); return insert(row); };
      return q;
    });
    expect((await post(yes)).statusCode).toBe(500);
    spy.mockRestore();
    db.broken.clear();
    expect(order().status).toBe('awaiting_payment');
    const again = (await post(yes)).json().messages.at(-1) as WebMessage;
    expect(again.text).toMatch(/SC-1001 payment ke intezar mein[^]*0101-555[^]*Rs 2700/);
    expect(db.rows('orders')).toHaveLength(1);
    expect((await say('mera order kahan hai', {})).text).toContain('0101-555');
    h.reads = 0;
    expect((await say('account number dobara bhej dein', {})).text).toContain('0101-555');
    expect(h.reads).toBe(0); // the AI never writes an account number
  });

  it.each(['kahan gaye mere paise? fraud ho aap log', 'mera order kahan hai, payment bhej chuka hoon', 'mujhe malik se baat karni hai, kis account mein paise bheje hain batao', 'bank se transfer kar diya hai', 'bank account wala order cancel kar dein', 'kis ko shikayat karoon, paise nahi mile'])('"%s" is read, not answered with the bank details', async (text) => {
    await toBank();
    h.reads = 0;
    expect((await say(text, { kind: 'order', needsHuman: true })).text).not.toContain('0101-555');
    expect(h.reads).toBe(1);
  });
  it.each(['account number kya hai', 'bank details dobara bhej dein', 'paise kahan bhejoon?', 'paise kahan bhejne hain', 'kis account mein payment karni hai?'])('"%s" gets them', async (text) => {
    await toBank();
    expect((await say(text, { kind: 'other', reply: 'x' })).text).toContain('0101-555');
  });

  it('a screenshot whose place in the books fails is not "arrived"; sent again it is', async () => {
    await toBank();
    db.broken.add('update payments');
    expect((await picture(JPEG, { id: 'once-more' })).statusCode).toBe(500);
    expect(order().payment_status).toBe('unpaid');
    db.broken.clear();
    expect((await picture(JPEG, { id: 'once-more' })).statusCode).toBe(200);
    expect([order().payment_status, db.rows('payments')[0]!.status, db.rows('payment_claims').map((c) => c.status)]).toEqual(['claimed', 'claimed', ['rejected', 'claimed']]);
  });

  it('the same for a typed yes: it says what became of the order', async () => {
    await readBack();
    const chat = db.rows('conversations')[0]!;
    // Placed, and the server stopped before the answer: the chat still stands at the question.
    Object.assign(order(), { status: 'confirmed', order_number: 'SC-1001', payment_method: 'cod', placed_at: new Date().toISOString() });
    expect(chat.current_state).toBe('selecting_payment');
    expect((await say('cash on delivery', {})).text).toContain('SC-1001 confirm');
    expect(db.rows('orders')).toHaveLength(1);
  });

  it('can be sent while the owner has the chat', async () => {
    await toBank();
    db.rows('conversations')[0]!.status = 'human_takeover';
    await picture();
    expect(order().payment_status).toBe('claimed');
    expect(db.rows('conversations')[0]!.status).toBe('human_takeover');
  });

  it('above the owner’s amount it is the only way, and at the amount it is not', async () => {
    above(270000); // the order below is exactly this, with delivery
    expect((await readBack()).buttons!.map((b) => b.title)).toEqual(['Cash on Delivery', 'Bank Transfer']);
    above(269900);
    const back = await say('COD kar dein', { kind: 'shopping', payment: 'cod' });
    expect(back.text).toMatch(/Rs 2699 se upar ke order ki payment advance[^]*Payment: Bank Transfer/);
    expect(back.buttons!.map((b) => b.title)).toEqual(['Confirm', 'Change karo']);
    expect((await say('haan', {})).text).toContain('0101-555');
    expect(order().status).toBe('awaiting_payment');
    // Nor afterwards: "COD kar dein" on the placed order is refused.
    expect((await say('COD kar dein', { kind: 'order', payment: 'cod' })).text).toContain('Cash on Delivery available nahi');
    expect(order().payment_method).toBe('bank_transfer');
  });

  it('an old Cash on Delivery button does not get round the amount', async () => {
    const back = await readBack();
    above(100000);
    expect((await say('Cash on Delivery', {}, { buttonId: back.buttons![0]!.id })).text).toContain('advance');
    expect(order().status).toBe('draft');
  });

  it('with no bank account left, an order that must be paid in advance goes to the owner', async () => {
    above(100000);
    db.rows('bank_accounts').length = 0;
    await readBack();
    expect(db.rows('conversations')[0]!.status).toBe('human_takeover');
    expect(db.rows('notifications').at(-1)!.body).toContain('paid in advance');
  });
});

describe('support: an order placed somewhere else', () => {
  const ASKS: Script = { kind: 'order', orderRequest: 'status' };
  let phones = 0;
  /** A number of its own per test: wrong tries are counted per number, over all chats. */
  const phone = () => `92333000${String(++phones).padStart(4, '0')}`;
  const typed = (p: string) => `0${p.slice(2, 5)}-${p.slice(5)}`;
  function whatsappOrder(o: Record<string, unknown> = {}) {
    const p = phone();
    const buyer = db.add('customers', { merchant_id: ALI, wa_id: p, name: 'Kashif Mehmood' });
    const chat = db.add('conversations', { merchant_id: ALI, customer_id: buyer.id, channel: 'whatsapp', status: 'bot_active', current_state: 'completed' });
    return { p, order: db.add('orders', { merchant_id: ALI, customer_id: buyer.id, conversation_id: chat.id, order_number: 'SC-1042', status: 'dispatched', payment_method: 'cod', payment_status: 'cod_pending', total: 777700, delivery_name: 'Kashif Mehmood', delivery_phone: p, delivery_address: 'House 99', delivery_area: 'Model Town', delivery_city: 'Lahore', courier: 'TCS', tracking_ref: 'TRK-55', eta_text: null, placed_at: '2026-08-30T00:00:00Z', ...o }) };
  }
  const myChat = () => db.rows('conversations').find((c) => c.channel === 'website')!;
  const note = () => db.rows('notifications').at(-1)!.body as string;

  it('asks for the order number and the mobile number, then tells the status and nothing private', async () => {
    const { p } = whatsappOrder();
    const ask = await say('mera order kahan hai');
    expect(ask.text).toMatch(/order number[^]*mobile number/);
    h.reads = 0;
    expect((await say('SC-1042')).text).toContain('mobile number bhi');
    const told = await say(typed(p));
    expect(told.text).toBe('Aapka order SC-1042 bhej diya gaya hai.');
    expect(h.reads).toBe(0); // the two numbers never go to the AI
    expect(JSON.stringify((await read()).json())).not.toMatch(/Kashif|House 99|Model Town|7777|TCS|TRK-55/);
    // Asked again in this chat, it is known; and it is always the status of now.
    db.rows('orders')[0]!.status = 'delivered';
    expect((await say('ab kahan hai?', ASKS)).text).toBe('Aapka order SC-1042 deliver ho chuka hai.');
  });

  it('both in one message, an old SK- order, and an order the buyer placed with another number on it', async () => {
    const a = whatsappOrder({ order_number: 'SK-1042', status: 'preparing' });
    expect((await say(`order 1042 ka status, ${typed(a.p)}`, ASKS)).text).toBe('Aapka order SK-1042 tayyar ho raha hai.');
    db.rows('orders')[0]!.delivery_phone = phone(); // a gift, say: the buyer's own WhatsApp number still opens it
    key = 'c'.repeat(64); after = undefined;
    expect((await say(`SK-1042 kahan hai? ${typed(a.p)}`, ASKS)).text).toContain('SK-1042 tayyar');
  });

  it('says the merchant’s own delivery estimate, and where a screenshot goes', async () => {
    const { p, order } = whatsappOrder({ eta_text: '2 se 3 din' });
    expect((await say(`SC-1042 ${p}`, ASKS)).text).toBe('Aapka order SC-1042 bhej diya gaya hai. Delivery: 2 se 3 din.');
    Object.assign(order, { status: 'awaiting_payment', payment_status: 'unpaid' });
    expect((await say('payment kar di hai', { kind: 'order', orderRequest: 'paid' })).text).toContain('usi chat mein bhej dein jahan order kiya tha');
  });

  it('does not say which of the two is wrong, and after three tries the owner takes over', async () => {
    const { p } = whatsappOrder();
    const wrong = phone();
    await say('mera order kahan hai');
    const badPhone = (await say(`SC-1042 ${typed(wrong)}`)).text;
    const badNumber = (await say(`SC-9999 ${typed(p)}`)).text;
    expect(badPhone).toBe(badNumber);
    expect(badPhone).toContain('koi order nahi mila');
    expect((await say(`SC-1041 ${typed(p)}`)).text).toContain('Malik ko bata diya');
    expect(myChat().status).toBe('human_takeover');
    expect(note()).toContain('told them nothing');
  });

  it('a new chat for every guess does not help: the number is closed for the day', async () => {
    const { p } = whatsappOrder();
    for (let i = 0; i < 10; i++) {
      key = i.toString(16).repeat(64); after = undefined;
      expect((await say(`SC-${2000 + i} ${p}`, ASKS)).text).toContain('koi order nahi mila');
    }
    key = 'e'.repeat(64); after = undefined;
    expect((await say(`SC-1042 ${p}`, ASKS)).text).toContain('Malik ko bata diya'); // even the right one
  });

  it('never finds another shop’s order', async () => {
    const { p, order } = whatsappOrder();
    order.merchant_id = OTHER;
    expect((await say(`SC-1042 ${p}`, ASKS)).text).toContain('koi order nahi mila');
  });

  it('cancelling or changing it is the owner’s: nothing happens to the order', async () => {
    const { p, order } = whatsappOrder({ status: 'confirmed' });
    expect((await say('mera order cancel kar dein', { kind: 'order', orderRequest: 'cancel' })).text).toMatch(/^Order cancel karwane ke liye/);
    expect((await say(`SC-1042 ${p}`)).text).toContain('Order SC-1042: Malik ko bata diya');
    expect(order.status).toBe('confirmed');
    expect(note()).toMatch(/wants to cancel order SC-1042 \(confirmed\)[^]*Call the customer[^]*mera order cancel kar dein/);
  });

  it('somebody without the number gets the owner', async () => {
    await say('mera order kahan hai');
    expect((await say('order number yaad nahi')).text).toContain('Malik ko bata diya');
    expect(myChat().status).toBe('human_takeover');
  });

  it('a question in between is answered and the numbers asked for again; buying drops it', async () => {
    await say('mera order kahan hai');
    const answer = await say('delivery kitne din mein hoti hai?', { kind: 'shopping', reply: '2 se 3 din lagte hain.' });
    expect(answer.text).toMatch(/din lagte hain[^]*order number/);
    expect((await say('polo kitne ki hai', { kind: 'shopping', shop: 'price', productQuery: 'polo' })).text).toContain('2500');
    expect(myChat().context.lookup).toBeUndefined();
  });

  it('the order placed in this chat needs no numbers', async () => {
    const back = await readBack();
    await say('Confirm', {}, { buttonId: back.buttons![0]!.id });
    expect((await say('mera order kahan hai')).text).toContain('Aapka order SC-1001 confirm ho chuka hai');
    expect((await say('mera 2700 wala order kab tak aayega?', ASKS)).text).toContain('SC-1001');
    expect((await say('SC-1042 kahan hai?', ASKS)).text).toContain('mobile number bhi'); // another one: not theirs yet
  });

  /** An order placed in this chat: SC-1001. */
  async function ownOrder(method = 0) {
    db.add('bank_accounts', { merchant_id: ALI, bank_name: 'Meezan Bank', account_title: 'Ali', account_number: '0101-555', is_default: true, is_active: true });
    const back = await readBack();
    await say(back.buttons![method]!.title, {}, { buttonId: back.buttons![method]!.id });
    return db.rows('orders').find((o) => o.order_number === 'SC-1001')!;
  }

  it('the yes to a cancel, sent again because its answer was lost, says that it is cancelled', async () => {
    const own = await ownOrder();
    await say('order cancel kar do', { kind: 'order', orderRequest: 'cancel' });
    own.status = 'cancelled'; // done, and then the server stopped
    expect((await say('haan')).text).toContain('order cancel kar diya hai');
    expect(myChat().status).toBe('bot_active');
  });

  it('a yes after asking about another order never cancels, or switches, the one of this chat', async () => {
    const { p } = whatsappOrder({ status: 'confirmed' });
    const own = await ownOrder();
    expect((await say('order cancel kar do', { kind: 'order', orderRequest: 'cancel' })).text).toContain('Order SC-1001 cancel kar doon?');
    await say('SC-1042 cancel karna hai', { kind: 'order', orderRequest: 'cancel' });
    expect((await say(typed(p))).text).toContain('Order SC-1042: Malik ko bata diya');
    myChat().status = 'bot_active';
    await say('haan');
    expect(own.status).toBe('confirmed');
  });

  it('the same for the question about Cash on Delivery', async () => {
    const { p } = whatsappOrder();
    const own = await ownOrder(1);
    expect((await say('COD kar dein', { kind: 'order', payment: 'cod' })).text).toContain('Cash on Delivery par kar doon?');
    expect((await say(`SC-1042 kahan hai? ${typed(p)}`, ASKS)).text).toContain('SC-1042 bhej diya');
    await say('ok');
    expect(own.payment_method).toBe('bank_transfer');
  });

  it('a second order can be asked about by its number, also after one was found', async () => {
    const { p, order } = whatsappOrder();
    await ownOrder();
    expect((await say(`order number 1042 kahan hai? ${typed(p)}`, ASKS)).text).toContain('SC-1042 bhej diya');
    db.add('orders', { ...order, id: 'third', order_number: 'SC-1060', status: 'delivered' });
    expect((await say(`aur order number 1060 ka? ${typed(p)}`, ASKS)).text).toContain('SC-1060 deliver ho chuka');
  });

  it('when the order of this chat is finished, cancelling means another one', async () => {
    whatsappOrder({ status: 'confirmed' });
    (await ownOrder()).status = 'delivered';
    expect((await say('mera order cancel kar dein', { kind: 'order', orderRequest: 'cancel' })).text).toMatch(/^Order cancel karwane ke liye/);
  });

  it('while bargaining, the answer ends with the price, so "theek hai" agrees to what was said last', async () => {
    const { p } = whatsappOrder();
    await say('polo kitne ki hai', { kind: 'shopping', shop: 'price', productQuery: 'polo' });
    await say('1500 mein de do', { kind: 'shopping', shop: 'offer', offerPaisa: 150000, offerScope: 'per_unit' }); // below the floor: the bot counters
    const said = await say(`SC-1042 kahan hai? ${typed(p)}`, ASKS);
    expect(said.text).toMatch(/SC-1042 bhej diya[^]*Polo Shirt Rs \d+ mein de sakta hoon/);
  });

  it('naming another order while one is being built does not drop the one being built', async () => {
    const { p, order } = whatsappOrder({ status: 'confirmed' });
    await readBack();
    expect((await say('SC-1042 cancel kar dein', { kind: 'order', orderRequest: 'cancel' })).text).toMatch(/ek hi message mein[^]*Confirm kar doon/);
    expect(db.rows('orders').filter((o) => o.status === 'draft')).toHaveLength(1);
    expect((await say(`SC-1042 ka status, ${typed(p)}`, ASKS)).text).toMatch(/SC-1042 confirm ho chuka[^]*Confirm kar doon/);
    expect([order.status, db.rows('orders').filter((o) => o.status === 'draft').length]).toEqual(['confirmed', 1]);
  });

  it('a complaint, or a cancel, that comes with the number is heard', async () => {
    const { p, order } = whatsappOrder();
    await say('SC-1042 kahan hai', ASKS);
    expect((await say(`${typed(p)}, kapra phata hua nikla hai, paise wapas chahiye`, { kind: 'order', needsHuman: true })).text).toContain('Malik ko bata diya');
    expect(note()).toMatch(/kapra phata hua[^]*Order SC-1042/);

    key = 'd'.repeat(64); after = undefined;
    order.status = 'confirmed';
    await say('SC-1042 kahan hai', ASKS);
    await say(`cancel kar do, number ${typed(p)}`, { kind: 'order', orderRequest: 'cancel' });
    expect(note()).toContain('wants to cancel order SC-1042');

    key = 'f'.repeat(64); after = undefined;
    await say('SC-1042 kahan hai', ASKS);
    expect((await say(`ye raha ${typed(p)}`, { kind: 'other', reply: 'Shukriya.' })).text).toContain('SC-1042 confirm ho chuka');
  });

  it('a mobile number asked about too often today is not called wrong', async () => {
    const { p } = whatsappOrder();
    for (let i = 0; i <= 10; i++) {
      key = i.toString(16).repeat(64); after = undefined;
      if (i < 10) expect((await say(`SC-1042 ${p}`, ASKS)).text).toContain('SC-1042');
    }
    expect((await say(`SC-1042 ${p}`, ASKS)).text).toContain('Malik ko bata diya');
    expect(note()).toContain('asked about 10 times today');
    expect(note()).not.toContain('do not belong together');
  });

  it('a mobile number written oddly does not become the order number', async () => {
    const { p } = whatsappOrder();
    await say('mera order kahan hai');
    await say('1042');
    expect((await say(`0${p.slice(2, 5)} ${p.slice(5, 9)} ${p.slice(9)}`)).text).toContain('SC-1042 bhej diya');
  });

  it('a problem goes to the owner at once, and the bot asks for what they will need', async () => {
    const { p } = whatsappOrder({ status: 'delivered' });
    expect((await say('shirt phati hui nikli', { kind: 'order', needsHuman: true })).text).toMatch(/Malik ko bata diya[^]*order number, mobile number aur masla/);
    expect(myChat().status).toBe('human_takeover');
    await say(`SC-1042 ${p}, bazu phata hua hai`); // stored for the owner, no reply from the bot
    expect(db.rows('messages').at(-1)).toMatchObject({ direction: 'inbound', body: expect.stringContaining('bazu') });

    key = 'd'.repeat(64); after = undefined;
    expect((await say(`SC-1042 ${p} galat size aaya hai`, { kind: 'order', needsHuman: true })).text).toContain('Masla yahin detail se');
    expect(note()).toContain('Order SC-1042 (delivered)');
  });
});

describe('one number, three open orders', () => {
  const PHONE = '923017654321';
  const open = (n: number, o: { status?: string; channel?: string; phone?: string } = {}) => {
    for (let i = 0; i < n; i++) {
      const chat = db.add('conversations', { merchant_id: ALI, customer_id: 'someone', channel: o.channel ?? 'website', status: 'bot_active' });
      db.add('orders', { merchant_id: ALI, customer_id: 'someone', conversation_id: chat.id, status: o.status ?? 'confirmed', delivery_phone: o.phone ?? PHONE, total: 1 });
    }
  };
  const place = async () => { const back = await readBack(); return say('Confirm', {}, { buttonId: back.buttons![0]!.id }); };

  it('the fourth is not placed: the owner decides, and no stock is held', async () => {
    open(3);
    expect((await place()).text).toContain('malik khud confirm karenge');
    expect(db.rows('orders').at(-1)!.status).toBe('draft');
    expect(db.rows('products')[0]!.stock).toBe(5);
    expect(db.rows('conversations').at(-1)!.status).toBe('human_takeover');
    expect(db.rows('notifications').at(-1)!.body).toContain(PHONE);
  });

  it('two browsers that confirm at the same moment do not both pass', async () => {
    open(2);
    const a = key, first = await readBack();
    key = 'c'.repeat(64); after = undefined;
    const second = await readBack();
    await Promise.all([post({ text: 'Confirm', buttonId: first.buttons![0]!.id }, { key: a }), post({ text: 'Confirm', buttonId: second.buttons![0]!.id }, { key: 'c'.repeat(64) })]);
    expect(db.rows('orders').filter((o) => o.delivery_phone === PHONE && o.status === 'confirmed')).toHaveLength(3);
  });

  it('suggests no add-on that it would then refuse', async () => {
    shopRow(ALI).settings.upsellEnabled = true;
    db.add('products', { id: 'cap', merchant_id: ALI, name: 'Cap', price: 50000, negotiable: false, stock: 5, track_stock: true, is_active: true, attributes: {}, images: [] });
    open(2);
    await place();
    expect(JSON.stringify(db.rows('messages').map((m) => m.body))).not.toContain('Cap');
  });

  it('delivered and cancelled ones, another number, and WhatsApp orders do not count', async () => {
    open(2);
    open(3, { status: 'delivered' });
    open(3, { status: 'cancelled' });
    open(3, { phone: '923009999999' });
    open(3, { channel: 'whatsapp' });
    await place();
    expect(db.rows('orders').at(-1)!.status).toBe('confirmed');
  });
});

describe('a shop with a clothes website and a shoe website', () => {
  const SHOES = 'https://www.ali-shoes.pk';
  const ask = async (text: string, productQuery: string, o: Parameters<typeof post>[1]) => {
    h.next = { kind: 'shopping', shop: 'price', productQuery };
    return ((await post({ text }, o)).json() as { messages: WebMessage[] }).messages.at(-1)!.text;
  };
  beforeEach(() => {
    db.add('website_sites', { host: 'ali-shoes.pk', merchant_id: ALI, name: 'Ali Shoes', last_seen_at: null });
    db.rows('products')[0]!.sites = ['ali.pk'];
    db.add('products', { id: 'boot', merchant_id: ALI, name: 'Leather Boot', price: 600000, negotiable: false, stock: 5, track_stock: true, is_active: true, attributes: {}, images: [], sites: ['ali-shoes.pk'] });
    db.add('products', { id: 'cap', merchant_id: ALI, name: 'Cap', price: 50000, negotiable: false, stock: 5, track_stock: true, is_active: true, attributes: {}, images: [], sites: null });
  });

  it('sells on each only its own products, and the ones that are for both', async () => {
    const shoes = { origin: SHOES, key: 'c'.repeat(64) };
    expect(await ask('polo kitne ki', 'polo', shoes)).toMatch(/polo.*available nahi/i);
    expect(await ask('boot kitne ka', 'boot', shoes)).toContain('6000');
    expect(await ask('cap kitne ki', 'cap', shoes)).toContain('500');
    expect(await ask('boot kitne ka', 'boot', {})).toMatch(/boot.*available nahi/i);
    expect(await ask('polo kitne ki', 'polo', {})).toContain('2500');
    expect(db.rows('conversations').map((c) => c.site)).toEqual(['ali-shoes.pk', 'ali.pk']);
  });

  it('never tells the AI about the other website’s products or name', async () => {
    await ask('salam', 'salam', { origin: SHOES });
    const read = h.input!;
    expect(read.businessName).toBe('Ali Shoes');
    expect(read.facts).toContain('Leather Boot');
    expect(JSON.stringify(read)).not.toMatch(/Polo|Ali Garments/);
  });

  it('does not suggest it after an order either', async () => {
    shopRow(ALI).settings.upsellEnabled = true;
    db.rows('products').find((p) => p.id === 'cap')!.sites = ['ali-shoes.pk']; // the cheapest, so it would be the one suggested
    const back = await readBack();
    await say('Confirm', {}, { buttonId: back.buttons![0]!.id });
    expect(JSON.stringify(db.rows('messages').map((m) => m.body))).not.toMatch(/Cap|Boot/);
  });

  it('shows each website’s name, also in the merchant’s own greeting', async () => {
    const name = async (origin: string, site?: string) => (await app.inject({ method: 'GET', url: `/api/v1/web-chat/${ALI}`, headers: { origin, ...(site ? { 'x-site': site } : {}) } })).json().name;
    expect([await name(SITE), await name(SHOES)]).toEqual(['Ali Garments', 'Ali Shoes']);
    // Our test page can stand in for one of the shop's websites. A real website cannot pretend to be another one.
    expect([await name('https://www.sahulatcart.com', 'ali-shoes.pk'), await name('https://www.sahulatcart.com', 'other.pk'), await name(SITE, 'ali-shoes.pk')]).toEqual(['Ali Shoes', 'Ali Garments', 'Ali Garments']);

    shopRow(ALI).bot_persona = { greeting: 'Salam! Ali Garments mein khush aamdeed.' };
    h.next = { kind: 'greeting', reply: '' };
    expect(((await post({ text: 'salam' }, { origin: SHOES, key: 'd'.repeat(64) })).json() as { messages: WebMessage[] }).messages.at(-1)!.text).toContain('Ali Shoes mein khush aamdeed');
  });
});

describe('when the database does not answer', () => {
  it.each([
    ['the chat', 'conversations'], ['the shop', 'merchants'], ['the order being built', 'orders'], ['the delivery areas', 'delivery_zones'], ['the products', 'products'], ['the visitor', 'customers'],
  ])('%s: nothing is guessed, the visitor can send it again, and hears none of the database’s words', async (_what, table) => {
    await readBack();
    const before = JSON.stringify([db.rows('orders'), db.rows('conversations')[0]!.current_state]);
    const said = db.rows('messages').filter((m) => m.sender === 'bot').length;
    db.broken.add(`select ${table}`);
    const r = await post({ id: 'the-same-message', text: 'haan' });
    expect([r.statusCode, r.json()]).toEqual([500, { error: 'failed' }]);
    db.broken.clear();
    expect(JSON.stringify([db.rows('orders'), db.rows('conversations')[0]!.current_state])).toBe(before);
    expect(db.rows('messages').filter((m) => m.sender === 'bot')).toHaveLength(said);
    expect((await post({ id: 'the-same-message', text: 'haan' })).json().messages.at(-1).text).toContain('SC-1001 confirm');
  });
});

describe('the owner and the bot', () => {
  it('the owner takes the chat while the AI is thinking: the bot says and does nothing', async () => {
    await say('polo kitne ki hai', { kind: 'shopping', shop: 'price', productQuery: 'polo' });
    const chat = db.rows('conversations')[0]!;
    const at = chat.current_state;
    h.onRead = () => Object.assign(chat, { status: 'human_takeover', current_state: 'handoff', context: { ...chat.context, resume_state: at } });
    const rows = db.rows('messages').length;
    await say('theek hai', { kind: 'shopping', shop: 'order' });
    expect(db.rows('messages')).toHaveLength(rows + 1); // the visitor's own
    expect(chat).toMatchObject({ status: 'human_takeover', current_state: 'handoff', unread_count: 1, context: { resume_state: at } });
  });

  it('more than 20 of one product is for the owner: a placed order holds stock, and nobody here has proven who they are', async () => {
    db.rows('products')[0]!.stock = 500;
    expect((await say('20 polo chahiye', { kind: 'shopping', shop: 'price', productQuery: 'polo', quantity: 20 })).text).toContain('2500');
    await say('21 kar dein', { kind: 'shopping', shop: 'order', quantity: 21 });
    expect(db.rows('conversations')[0]!.status).toBe('human_takeover');
    expect(db.rows('notifications').at(-1)!.body).toContain('from your website: 21 × Polo Shirt');
  });

  it('a chat the bot gives to the owner is waiting there at once, and one they took over tells them of a new message, once', async () => {
    const waiting = async () => (await app.inject({ method: 'GET', url: '/api/v1/admin/dashboard', headers: OWNER })).json().chatsWaiting;
    await say('salam', { kind: 'greeting' });
    await say('mera order kharab aya hai', { kind: 'order', needsHuman: true });
    const chat = db.rows('conversations')[0]!;
    expect([chat.unread_count, chat.context.support, await waiting()]).toEqual([1, true, 1]);
    const told = () => db.rows('notifications').length;
    const before = told();
    await say('SC-1042');
    expect(told()).toBe(before); // they have been told of this chat already
    tick();
    await app.inject({ method: 'GET', url: `/api/v1/admin/conversations/${chat.id}`, headers: OWNER }); // read
    await say('koi hai?');
    chat.unread_count = 0; // the inbox is open and reads each line as it comes
    await say('hello?');
    expect(told()).toBe(before + 1);
    expect(db.rows('notifications').at(-1)).toMatchObject({ title: 'New message in a website chat you took over', body: expect.stringContaining('koi hai?') });
  });

  it('every message that is counted gets an answer, also a second thank-you', async () => {
    const [first, second] = [await say('shukriya', {}), await say('shukriya', {})];
    expect(first.text).toContain('Shukriya');
    expect(second.text).toBe('Ji zaroor 😊');
  });
});

describe('what the AI may say', () => {
  it('a number from the visitor’s own address is not a price', async () => {
    await say('polo kitne ki hai', { kind: 'shopping', shop: 'price', productQuery: 'polo' });
    await say('theek hai', { kind: 'shopping', shop: 'order' });
    await say('Ahmed, House 500', { kind: 'shopping', delivery: { name: 'Ahmed', address: 'House 500 Street 2' } });
    expect((await say('polo ka price?', { kind: 'shopping', reply: 'Ji bilkul, polo ka price Rs 500 hai.' })).text).not.toContain('500 hai');
    expect((await say('delivery?', { kind: 'shopping', reply: 'Delivery Rs 300 hai.' })).text).not.toContain('Rs 300'); // from our own "jaise 0300 1234567"
    expect((await say('polo ka price?', { kind: 'shopping', reply: 'Ji bilkul, polo Rs 2500 ka hai.' })).text).toContain('2500');
  });
});

describe('one visitor, one chat', () => {
  const salam: Script = { kind: 'greeting', reply: 'Walaikum salam!' };

  it('keeps only a hash of the key, and shows a chat to nobody else', async () => {
    await say('salam', salam);
    expect(JSON.stringify([db.rows('customers'), db.rows('messages')])).not.toContain(KEY);
    expect((await read()).json().messages).toHaveLength(2);
    expect((await read({ key: 'b'.repeat(64) })).json().messages).toEqual([]);
    expect((await read({ shop: OTHER, origin: 'https://other.pk' })).json().messages).toEqual([]);
    // Knowing the id the portal shows is not enough: it is not a key.
    expect((await read({ key: String(db.rows('customers')[0]!.wa_id) })).statusCode).toBe(400);
  });

  it('gives back only what is newer than the last message it was told about', async () => {
    await say('salam', salam);
    await say('polo kitne ki hai', { kind: 'shopping', shop: 'price', productQuery: 'polo' });
    const all = (await read()).json().messages as WebMessage[];
    const r = await app.inject({ method: 'GET', url: `/api/v1/web-chat/${ALI}/messages?after=${encodeURIComponent(all[1]!.at)}`, headers: { origin: SITE, 'x-visitor': key } });
    expect(r.json().messages).toEqual(all.slice(2));
  });

  it('handles a message once when the chat box sends it again', async () => {
    h.next = salam;
    const first = await post({ id: 'same-message', text: 'salam' });
    const again = await post({ id: 'same-message', text: 'salam' });
    expect(again.json().messages).toEqual(first.json().messages);
    expect(h.reads).toBe(1);
  });

  it('an old message is not run once more was said: its "haan" would place the newer order', async () => {
    db.broken.add('select products');
    expect((await post({ id: 'first-message', text: 'haan' })).statusCode).toBe(500);
    db.broken.clear();
    const back = await readBack();
    expect(back.text).toContain('Total');
    for (let i = 0; i < 3; i++) expect((await post({ id: 'first-message', text: 'haan' })).json().messages.at(-1).text).toContain('purana ho gaya');
    expect(db.rows('orders')[0]!.status).toBe('draft');
    h.next = { kind: 'other', reply: 'Doosra.' };
    await post({ id: 'second-message', text: 'salam' });
    h.reads = 0;
    await post({ id: 'second-message', text: 'salam' }); // that one was answered
    expect(h.reads).toBe(0);
  });

  it('answers a message whose first try died before the reply', async () => {
    await say('salam', salam);
    db.add('messages', { conversation_id: db.rows('conversations')[0]!.id, merchant_id: ALI, direction: 'inbound', sender: 'customer', type: 'text', body: 'polo kitne ki hai', wa_message_id: `web:${db.rows('conversations')[0]!.id}:cut-off-1` });
    h.next = { kind: 'shopping', shop: 'price', productQuery: 'polo' };
    const r = await post({ id: 'cut-off-1', text: 'polo kitne ki hai' });
    expect(r.json().messages.at(-1).text).toContain('2500');
    expect(db.rows('messages').filter((m) => m.body === 'polo kitne ki hai')).toHaveLength(1);
  });

  it('refuses a message that is not one', async () => {
    for (const payload of [{ text: '' }, { text: 'x'.repeat(1001) }, { text: 'hi', id: 'a:b:c:d:e' }, { text: 'hi', after: 'yesterday' }]) expect((await post(payload)).statusCode).toBe(400);
    expect((await post({ text: 'hi' }, { key: 'short' })).statusCode).toBe(400);
  });
});

describe('limits', () => {
  const chatter: Script = { kind: 'other', reply: 'Ji.' };
  const old = (n: number, row: Record<string, unknown>) => { for (let i = 0; i < n; i++) db.add('messages', { conversation_id: db.rows('conversations')[0]!.id, merchant_id: ALI, type: 'text', body: '…', ...row }); };

  it('asks a visitor who writes too fast to slow down, with no AI call', async () => {
    await say('salam', chatter);
    old(LIMITS.messagesPerMinute, { direction: 'inbound', sender: 'customer' });
    h.reads = 0;
    expect((await say('jaldi', chatter)).text).toContain('Thoda ruk kar');
    expect(h.reads).toBe(0);
    expect(db.rows('messages').some((m) => m.body === 'jaldi')).toBe(false);
  });

  it('a message that came too fast can be sent again', async () => {
    await say('salam', chatter);
    old(LIMITS.messagesPerMinute, { direction: 'inbound', sender: 'customer' });
    expect((await post({ text: 'jaldi' })).json().again).toBe(true);
    expect((await read()).json().again).toBeUndefined();
  });

  it('after "Hand back" the day’s answers start again, also once an order is finished', async () => {
    await say('salam', chatter);
    old(LIMITS.answersPerDay, { direction: 'outbound', sender: 'bot' });
    await say('aur?', chatter);
    tick();
    await app.inject({ method: 'POST', url: `/api/v1/admin/conversations/${db.rows('conversations')[0]!.id}/release`, headers: OWNER });
    expect((await say('polo?', chatter)).text).toBe('Ji.');
    const back = await readBack();
    await say('Confirm', {}, { buttonId: back.buttons![0]!.id });
    expect((await say('aur?', chatter)).text).toBe('Ji.');
  });

  it('gives the chat to the owner after the day’s answers', async () => {
    await say('salam', chatter);
    old(LIMITS.answersPerDay, { direction: 'outbound', sender: 'bot' });
    h.reads = 0;
    expect((await say('aur?', chatter)).text).toContain('malik');
    expect(h.reads).toBe(0);
    expect(db.rows('conversations')[0]).toMatchObject({ status: 'human_takeover', context: { resume_state: 'browsing' } });
    expect(db.rows('notifications').at(-1)).toMatchObject({ type: 'takeover_request' });
  });

  describe('the messages of the month', () => {
    const usage = () => db.rows('message_usage')[0]!;
    const titles = () => db.rows('notifications').map((n) => n.title);
    const other = (n: number) => { key = n.toString(16).padStart(64, 'e'); after = undefined; };
    beforeEach(() => { db.add('message_usage', { merchant_id: ALI, phone_number_id: `web:${ALI}`, period_month: '2026-09', outbound_count: 0, inbound_count: 0, llm_calls: 0, llm_calls_day: db.karachiToday }); });

    it('counts what the bot answers, once each, and not what the owner answers', async () => {
      h.next = chatter;
      await post({ id: 'same-message', text: 'salam' });
      await post({ id: 'same-message', text: 'salam' });
      expect(usage().inbound_count).toBe(1);
      db.rows('conversations')[0]!.status = 'human_takeover';
      await post({ text: 'malik?' });
      expect(usage().inbound_count).toBe(1);
    });

    it('uses the month’s first, then the bought ones, then gives chats to the owner with no AI call', async () => {
      usage().inbound_count = WEBSITE_MESSAGES_PER_MONTH - 1;
      shopRow(ALI).website_messages_extra = 1;
      expect((await say('salam', chatter)).text).toBe('Ji.');
      expect(titles()).toEqual(['Website messages used up for this month']);
      expect(db.rows('notifications')[0]!.body).toContain('1 extra messages');
      expect((await say('aur?', chatter)).text).toBe('Ji.');
      expect(titles().at(-1)).toBe('Extra website messages used up');
      expect(await websiteMessages(db.client, ALI)).toEqual({ used: 3000, limit: 3000, extra: 0 });

      h.reads = 0;
      other(1); // a new visitor is not lost either: the owner gets the chat
      expect((await say('salam', chatter)).text).toContain('malik');
      expect(h.reads).toBe(0);
      expect(db.rows('conversations').at(-1)!.status).toBe('human_takeover');
      expect(db.rows('notifications').at(-1)!.body).toContain('used up');
      expect(await websiteMessages(db.client, ALI)).toEqual({ used: 3000, limit: 3000, extra: 0 });
    });

    it('somebody the owner blocked gets no answer and costs nothing', async () => {
      await say('salam', chatter);
      db.rows('customers')[0]!.is_blocked = true;
      for (let n = 0; n < 3; n++) expect((await post({ text: 'hello?' })).json().messages.filter((m: WebMessage) => m.from === 'shop')).toHaveLength(1);
      expect(usage().inbound_count).toBe(1);
    });

    it('starts again on the 1st, and keeps the bought ones', async () => {
      Object.assign(usage(), { inbound_count: WEBSITE_MESSAGES_PER_MONTH, period_month: '2026-08' });
      shopRow(ALI).website_messages_extra = 600;
      await say('salam', chatter);
      expect(await websiteMessages(db.client, ALI)).toEqual({ used: 1, limit: 3000, extra: 600 });
    });

    it('finishes an order that is being placed when they run out', async () => {
      await say('polo kitne ki hai', { kind: 'shopping', shop: 'price', productQuery: 'polo' });
      await say('theek hai', { kind: 'shopping', shop: 'order' });
      usage().inbound_count = WEBSITE_MESSAGES_PER_MONTH;
      const back = await say('Ahmed, House 5, Johar Town Lahore, 0301-7654321', { kind: 'shopping', delivery: { ...ADDRESS, phone: '0301-7654321' } });
      expect((await say('Confirm', {}, { buttonId: back.buttons![0]!.id })).text).toContain('confirm');
      expect(db.rows('orders')[0]!.status).toBe('confirmed');
    });

    it('one internet address cannot use up a shop’s month', async () => {
      h.next = chatter;
      for (let n = 0; n < LIMITS.answersPerAddressPerDay; n++) await post({ text: 'x' }, { key: (n % 40).toString(16).padStart(64, 'f'), ip: '198.51.100.7' });
      const used = usage().inbound_count;
      expect(used).toBeLessThanOrEqual(LIMITS.answersPerAddressPerDay);
      expect((await post({ text: 'x' }, { key: '9'.repeat(64), ip: '198.51.100.7' })).json().messages[0].text).toContain('Maazrat');
      expect(usage().inbound_count).toBe(used);
      expect((await post({ text: 'x' }, { key: '8'.repeat(64), ip: '198.51.100.8' })).json().messages.at(-1).text).toBe('Ji.');
    });
  });

  it('one internet address cannot open chats without end', async () => {
    h.next = chatter;
    const from = (n: number) => post({ text: 'salam' }, { key: n.toString(16).padStart(64, '0'), ip: '192.0.2.99' });
    for (let n = 1; n <= LIMITS.newChatsPerHour; n++) await from(n);
    expect(db.rows('conversations')).toHaveLength(LIMITS.newChatsPerHour);
    expect((await from(500)).json().messages[0].text).toContain('Maazrat');
    expect(db.rows('conversations')).toHaveLength(LIMITS.newChatsPerHour);
  });

  it('nor a whole block of IPv6 addresses, which one home can use one after the other', async () => {
    h.next = chatter;
    const from = (n: number) => post({ text: 'salam' }, { key: `5${n.toString(16).padStart(63, '0')}`, ip: `2001:db8:7:9:${n.toString(16)}::1` });
    for (let n = 1; n <= LIMITS.newChatsPerHour; n++) await from(n);
    expect((await from(500)).json().messages[0].text).toContain('Maazrat');
    expect(db.rows('conversations')).toHaveLength(LIMITS.newChatsPerHour);
  });

  it('text the database would refuse is stored without it', async () => {
    await say(`salam\0 \ud83d ${'x'.repeat(20)}`, chatter);
    expect(db.rows('messages')[0]!.body).toBe(`salam  ${'x'.repeat(20)}`);
    expect((await post({ text: '\0' })).statusCode).toBe(400);
  });

  it('a picture is a picture only with a size', () => {
    expect(isJpeg(PICTURE)).toBe(true);
    expect(isJpeg(PICTURE.subarray(0, 24))).toBe(false);
    expect(isJpeg(Buffer.alloc(0))).toBe(false);
  });

  it('no cache keeps a chat', async () => {
    await say('salam', chatter);
    const r = await read();
    expect([r.headers['cache-control'], r.headers.vary]).toEqual(['no-store', 'Origin, x-visitor, x-site']);
  });

  it('visitors do not share the portal’s request limit', () => {
    expect(bucketFor('/api/v1/web-chat/:shop/messages')).toBe('webchat');
  });
});

it('the AI is not told about WhatsApp or STOP in a website chat', () => {
  const input = { text: 'hi', businessName: 'Ali', facts: '', situation: '' };
  expect(turnPrompt({ ...input, website: true })).not.toMatch(/WhatsApp|STOP/);
  expect(turnPrompt(input)).toMatch(/on WhatsApp: 1-2 short[^]*single word STOP/);
});
