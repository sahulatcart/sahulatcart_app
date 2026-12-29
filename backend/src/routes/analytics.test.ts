// The Analytics report through the real server: who may read it, which periods exist, whose rows.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { FakeDb } from '../test-support/fake-db';

const fake = new FakeDb();
const USERS: Record<string, { id: string; email: string; user_metadata: Record<string, unknown> }> = {
  'jwt.staff.sig': { id: 'u-staff', email: 'staff@shop.pk', user_metadata: {} },
};
vi.mock('../lib/supabase', () => ({
  getServiceClient: () => fake.client,
  getAnonClient: () => ({ auth: { getUser: async (token: string) => (USERS[token] ? { data: { user: USERS[token] }, error: null } : { data: { user: null }, error: { message: 'bad' } }) } }),
}));

let app: FastifyInstance;
const staff = { authorization: 'Bearer jwt.staff.sig' };
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

beforeAll(async () => {
  fake.add('merchants', { id: 'M', business_name: 'Ali Store', status: 'active', plan: 'pilot', settings: { botEnabled: true }, negotiation_defaults: {}, bot_persona: {} });
  fake.add('merchants', { id: 'M2', business_name: 'Other Store', status: 'active', plan: 'pilot', settings: {}, negotiation_defaults: {}, bot_persona: {} });
  fake.add('merchant_users', { id: 'mu-s', merchant_id: 'M', auth_user_id: 'u-staff', role: 'staff', is_active: true, email: 'staff@shop.pk' });
  const c = fake.add('conversations', { merchant_id: 'M', status: 'bot_active', current_state: 'completed', last_message_at: hoursAgo(1) });
  fake.add('conversations', { merchant_id: 'M', status: 'bot_active', current_state: 'browsing', last_message_at: hoursAgo(48) });
  fake.add('conversations', { merchant_id: 'M2', status: 'human_takeover', current_state: 'handoff', last_message_at: hoursAgo(1) });
  fake.add('orders', { merchant_id: 'M', conversation_id: c.id, order_number: 'SC-1', status: 'confirmed', payment_method: 'cod', payment_status: 'cod_pending', total: 120000, placed_at: hoursAgo(1), created_at: hoursAgo(1) });
  fake.add('orders', { merchant_id: 'M2', conversation_id: null, order_number: 'SC-1', status: 'confirmed', payment_method: 'cod', payment_status: 'cod_pending', total: 777700, placed_at: hoursAgo(1), created_at: hoursAgo(1) });
  const { buildServer } = await import('../server');
  app = await buildServer();
  await app.ready();
});
afterAll(() => app.close());

describe('GET /api/v1/admin/analytics', () => {
  it('needs a login', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/analytics' })).statusCode).toBe(401);
  });

  it('staff may read their own shop\'s report; 30 days when no period is named', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/admin/analytics', headers: staff });
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b).toMatchObject({ days: 30, bucketDays: 1, totalOrders: 1, salesRevenue: 120000, chats: { decided: 2, closed: 1, quiet: 1, lost: 0 } });
    expect(b.series).toHaveLength(30);
    expect(JSON.stringify(b)).not.toContain('777700'); // the other shop's order
  });

  it('offers 7, 30 and 91 days and refuses anything else', async () => {
    const week = await app.inject({ method: 'GET', url: '/api/v1/admin/analytics?days=7', headers: staff });
    expect(week.json()).toMatchObject({ days: 7, chats: { closed: 1, quiet: 1 } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/analytics?days=91', headers: staff })).json().series).toHaveLength(13);
    for (const bad of ['90', '0', '-7', 'abc', '36500']) expect((await app.inject({ method: 'GET', url: `/api/v1/admin/analytics?days=${bad}`, headers: staff })).statusCode).toBe(400);
  });
});
