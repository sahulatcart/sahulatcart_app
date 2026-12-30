// The two switches of the website bot through the real server: the founders open a shop, and only then
// does the merchant's own button work. What the chat then does is in web-chat/web-chat.test.ts.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
const settings = (id: string) => db.rows('merchants').find((m) => m.id === id)!.settings;

describe('the merchant’s button', () => {
  it('is locked until the founders open the shop, and the server refuses it too', async () => {
    expect((await call('owner', 'GET', '/admin/settings')).json().websiteBot).toEqual({ open: false, shopId: ALI });
    const r = await turnOn('owner');
    expect([r.statusCode, r.json().error]).toEqual([403, { code: 'website_bot_locked', message: 'Contact Sahulatcart for website bot activation' }]);
    // Nor through the general settings route.
    expect((await call('owner', 'PATCH', '/admin/settings', { settings: { websiteChat: { enabled: true, sites: ['ali.pk'] } } })).statusCode).toBe(400);
    expect(settings(ALI)).toEqual({ codEnabled: true });
  });

  it('works for the opened shop only, from the first moment, and keeps the other settings', async () => {
    expect((await open(ALI)).statusCode).toBe(200);
    expect((await call('owner', 'GET', '/admin/settings')).json().websiteBot.open).toBe(true);
    expect((await call('other', 'GET', '/admin/settings')).json().websiteBot.open).toBe(false);
    expect((await turnOn('other')).statusCode).toBe(403);

    expect(await icon('https://ali.pk')).toBe(403); // opened, but the owner has not turned it on
    expect((await turnOn('owner')).json().websiteChat).toEqual({ enabled: true, sites: ['ali.pk'] });
    expect(settings(ALI)).toEqual({ codEnabled: true, websiteChat: { enabled: true, sites: ['ali.pk'] } });
    expect(await icon('https://ali.pk')).toBe(200);

    expect((await call('owner', 'PUT', '/admin/website-bot', { enabled: false, sites: ['ali.pk'] })).statusCode).toBe(200);
    expect(await icon('https://ali.pk')).toBe(403);
  });

  it('can be tried on our own test page before the shop has entered a website', async () => {
    await open(ALI);
    expect((await turnOn('owner', [])).statusCode).toBe(200);
    expect([await icon('https://www.sahulatcart.com'), await icon('https://ali.pk')]).toEqual([200, 403]);
  });

  it('is not for staff, and takes only a website address', async () => {
    await open(ALI);
    expect((await turnOn('staff')).statusCode).toBe(403);
    for (const bad of ['my shop', '@ali', 'javascript:alert(1)', 'localhost', '', 5]) expect((await turnOn('owner', [bad])).statusCode).toBe(400);
    expect((await call('owner', 'PUT', '/admin/website-bot', { enabled: 'yes', sites: [] })).statusCode).toBe(400);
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
    expect((await call('founder', 'GET', '/platform/website-bot')).json()).toEqual({ on: false, shops: [{ id: ALI, name: 'Ali Garments', open: true }, { id: OTHER, name: 'Other', open: true }] });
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
    const { websiteBot } = (await call('founder', 'GET', `/platform/merchants/${ALI}`)).json();
    expect(websiteBot).toEqual({ on: true, open: true, chatsThisMonth: 0, limit: 3000 });
  });
});
