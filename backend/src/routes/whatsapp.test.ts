// The shop's website / social page for Meta's signup popup, through the real server.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { FakeDb } from '../test-support/fake-db';

const fake = new FakeDb();
const USERS: Record<string, { id: string; email: string }> = {
  'jwt.owner.sig': { id: 'u-owner', email: 'owner@shop.pk' },
  'jwt.staff.sig': { id: 'u-staff', email: 'staff@shop.pk' },
};
vi.mock('../lib/supabase', () => ({
  getServiceClient: () => fake.client,
  getAnonClient: () => ({
    auth: { getUser: async (token: string) => (USERS[token] ? { data: { user: { ...USERS[token], user_metadata: {} } }, error: null } : { data: { user: null }, error: { message: 'bad' } }) },
  }),
}));

let app: FastifyInstance;
const owner = { authorization: 'Bearer jwt.owner.sig' };
const staff = { authorization: 'Bearer jwt.staff.sig' };
beforeAll(async () => {
  fake.add('merchants', { id: 'M', business_name: 'Ali Store', email: 'ali@example.com', phone: '923001234567', timezone: 'Asia/Karachi', settings: { codEnabled: true } });
  fake.add('merchants', { id: 'M2', business_name: 'Other', email: 'o@example.com', phone: '923009999999', timezone: 'Asia/Karachi', settings: {} });
  fake.add('merchant_users', { id: 'member-owner', merchant_id: 'M', auth_user_id: 'u-owner', role: 'owner', is_active: true, email: 'owner@shop.pk' });
  fake.add('merchant_users', { id: 'member-staff', merchant_id: 'M', auth_user_id: 'u-staff', role: 'staff', is_active: true, email: 'staff@shop.pk' });
  const { buildServer } = await import('../server');
  app = await buildServer();
  await app.ready();
});
afterAll(() => app.close());

const put = (headers: Record<string, string>, website: unknown) => app.inject({ method: 'PUT', url: '/api/v1/admin/whatsapp/website', headers, payload: { website } });
const shop = (id: string) => fake.rows('merchants').find((m) => m.id === id)!;

describe('PUT /api/v1/admin/whatsapp/website', () => {
  it('a shop with no link gets no pre-fill, and the status says so', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/admin/whatsapp', headers: owner });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ status: 'none', signupPrefill: { website: null, business: null } });
  });

  it('staff may not change it', async () => {
    expect((await put(staff, 'instagram.com/alistore')).statusCode).toBe(403);
    expect(shop('M').settings).toEqual({ codEnabled: true });
  });

  it('refuses something that is not a link, and says what to paste', async () => {
    const r = await put(owner, '@alistore');
    expect(r.statusCode).toBe(400);
    expect(r.json().error.message).toContain('https://');
    expect(shop('M').settings).toEqual({ codEnabled: true });
  });

  it('saves the link for this shop only and answers what the popup will be opened with', async () => {
    const r = await put(owner, 'instagram.com/alistore');
    expect(r.statusCode).toBe(200);
    expect(r.json().signupPrefill).toEqual({
      website: 'https://instagram.com/alistore',
      business: { name: 'Ali Store', email: 'ali@example.com', website: 'https://instagram.com/alistore', address: { country: 'PK' }, timezone: 'UTC+05:00' },
    });
    expect(shop('M').settings).toEqual({ codEnabled: true, website: 'https://instagram.com/alistore' });
    expect(shop('M2').settings).toEqual({});
    const status = await app.inject({ method: 'GET', url: '/api/v1/admin/whatsapp', headers: owner });
    expect(status.json().signupPrefill.business.website).toBe('https://instagram.com/alistore');
  });

  it('an empty value clears it', async () => {
    const r = await put(owner, '');
    expect(r.statusCode).toBe(200);
    expect(r.json().signupPrefill).toEqual({ website: null, business: null });
    expect(shop('M').settings).toEqual({ codEnabled: true });
  });
});
