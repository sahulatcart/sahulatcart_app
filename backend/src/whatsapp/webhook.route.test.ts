// P6 (FR-P6.5): a signed Meta payload through the real HTTP route — signature → claim → process → reply sent.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { FakeDb } from '../test-support/fake-db';

const SECRET = 'meta-app-secret-for-tests';
vi.hoisted(() => { process.env.META_APP_SECRET = 'meta-app-secret-for-tests'; });

const fake = new FakeDb();
const sent = vi.hoisted(() => ({ texts: [] as { to: string; body: string }[] }));
vi.mock('../lib/supabase', () => ({ getServiceClient: () => fake.client, getAnonClient: () => ({ auth: { getUser: async () => ({ data: { user: null }, error: { message: 'n/a' } }) } }) }));
vi.mock('../whatsapp/client', () => ({
  sendText: async (_p: string, to: string, body: string) => { sent.texts.push({ to, body }); return { waMessageId: `wamid.out.${sent.texts.length}` }; },
  sendImage: async () => ({ waMessageId: null }), sendDocument: async () => ({ waMessageId: null }), sendTemplate: async () => ({ waMessageId: null }), sendButtons: async () => ({ waMessageId: null }),
}));
vi.mock('../llm', async (importOriginal) => {
  const real = await importOriginal<typeof import('../llm')>();
  const { blankRead } = await import('../test-support/flow-mocks');
  return { ...real, getLlmClient: () => ({
    readTurn: async () => ({ ...blankRead(), kind: 'greeting' }),
    compose: async () => { throw new real.LlmUnavailableError('phrasing off in tests'); },
    transcribeAudio: async () => null, describeImage: async () => null,
  }) };
});

let app: FastifyInstance;
beforeAll(async () => {
  fake.add('merchants', { id: 'M1', business_name: 'Ali Store', status: 'active', phone: '923009999999', settings: { botEnabled: true }, bot_persona: {}, negotiation_defaults: {}, business_hours: null });
  fake.add('whatsapp_numbers', { id: 'num-1', merchant_id: 'M1', phone_number_id: 'PN1', status: 'connected' });
  const { buildServer } = await import('../server');
  app = await buildServer();
  await app.ready();
});
afterAll(() => app.close());

const payload = (id: string, text: string) => JSON.stringify({
  object: 'whatsapp_business_account',
  entry: [{ id: 'WABA1', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '923009999999', phone_number_id: 'PN1' },
    contacts: [{ profile: { name: 'Ahmed' }, wa_id: '923001234567' }],
    messages: [{ from: '923001234567', id, timestamp: '1760000000', type: 'text', text: { body: text } }],
  } }] }],
});
const sign = (body: string) => 'sha256=' + crypto.createHmac('sha256', SECRET).update(body).digest('hex');
const post = (body: string, signature?: string) => app.inject({ method: 'POST', url: '/api/v1/webhook/whatsapp', headers: { 'content-type': 'application/json', ...(signature ? { 'x-hub-signature-256': signature } : {}) }, payload: body });

describe('POST /api/v1/webhook/whatsapp', () => {
  it('refuses a missing or wrong signature before touching the database', async () => {
    const body = payload('wamid.bad', 'salam');
    expect((await post(body)).statusCode).toBe(401);
    expect((await post(body, sign(body + ' '))).statusCode).toBe(401);
    expect(fake.rows('webhook_events')).toHaveLength(0);
  });

  it('a signed first message: 200 to Meta, the row is claimed, the customer and chat exist, the bot replied', async () => {
    const body = payload('wamid.1', 'salam');
    const r = await post(body, sign(body));
    expect(r.statusCode).toBe(200);
    expect(r.body).toBe('EVENT_RECEIVED');
    const { drainWebhooks } = await import('./webhook');
    await drainWebhooks(5_000);
    expect(fake.rows('webhook_events').find((e) => e.event_id === 'wamid.1')).toMatchObject({ status: 'processed', payload: null });
    expect(fake.rows('customers')[0]).toMatchObject({ merchant_id: 'M1', wa_id: '923001234567', name: 'Ahmed', wa_opt_in_status: 'in' });
    const msgs = fake.rows('messages');
    expect(msgs.map((m) => m.direction)).toEqual(['inbound', 'outbound']);
    expect(sent.texts).toHaveLength(1);
    expect(sent.texts[0]!.to).toBe('923001234567');
  });

  it('a redelivery of the same message id is a duplicate: no second reply', async () => {
    const body = payload('wamid.1', 'salam');
    expect((await post(body, sign(body))).statusCode).toBe(200);
    const { drainWebhooks } = await import('./webhook');
    await drainWebhooks(5_000);
    expect(sent.texts).toHaveLength(1);
  });

  it('a payload for a number we do not serve is accepted and ignored', async () => {
    const body = payload('wamid.2', 'hi').replace('"phone_number_id":"PN1"', '"phone_number_id":"PN-unknown"');
    expect((await post(body, sign(body))).statusCode).toBe(200);
    expect(sent.texts).toHaveLength(1);
  });

  it('a message whose first run failed is replayed, but not once the buyer has written again; after three tries the merchant is told', async () => {
    const { drainWebhooks, replayStuckMessages } = await import('./webhook');
    const arrive = async (id: string, text: string) => { const b = payload(id, text); await post(b, sign(b)); await drainWebhooks(5_000); };
    const event = (id: string) => fake.rows('webhook_events').find((e) => e.event_id === id)!;
    const again = async () => { await replayStuckMessages(fake.client); await drainWebhooks(5_000); };
    // The rows of the fake database have a clock of their own, long ago: "ten minutes old" is said by hand.
    const age = (id: string) => { event(id).received_at = new Date(Date.now() - 10 * 60_000).toISOString(); };
    fake.broken.add('select products');
    await arrive('wamid.r1', 'haan');
    fake.broken.clear();
    expect([event('wamid.r1').status, sent.texts.length]).toEqual(['received', 1]);
    Object.assign(event('wamid.r1'), { attempts: 0 });
    age('wamid.r1');
    await again();
    expect([event('wamid.r1').status, sent.texts.length]).toEqual(['processed', 2]);

    fake.broken.add('select products');
    await arrive('wamid.r2', 'haan');
    fake.broken.clear();
    Object.assign(event('wamid.r2'), { attempts: 0 });
    age('wamid.r2');
    fake.add('messages', { conversation_id: chatOf('923001234567').id, direction: 'inbound', wa_message_id: 'wamid.later', body: 'kurta bhi', created_at: new Date().toISOString() });
    await again();
    expect([event('wamid.r2').status, sent.texts.length]).toEqual(['processed', 2]); // nothing said, nothing done

    fake.broken.add('select products');
    await arrive('wamid.r3', 'koi hai?');
    Object.assign(event('wamid.r3'), { attempts: 3 });
    age('wamid.r3');
    await again();
    fake.broken.clear();
    expect(event('wamid.r3').status).toBe('dead_letter');
    expect(fake.rows('notifications').at(-1)).toMatchObject({ title: 'A customer got no answer', body: expect.stringContaining('koi hai?') });
    fake.rows('messages').splice(fake.rows('messages').findIndex((m) => m.wa_message_id === 'wamid.later'), 1);
    sent.texts.length = 1;
  });

  it('the webhook is never rate limited', async () => {
    const r = await post(payload('wamid.3', 'hi'), sign(payload('wamid.3', 'hi')));
    expect(r.headers['x-ratelimit-limit']).toBeUndefined();
  });
});

// Meta "coexistence": the shop number is also on the merchant's WhatsApp Business app.
const echo = (id: string, to: string, text: string) => JSON.stringify({
  object: 'whatsapp_business_account',
  entry: [{ id: 'WABA1', changes: [{ field: 'smb_message_echoes', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '923009999999', phone_number_id: 'PN1' },
    message_echoes: [{ from: '923009999999', to, id, timestamp: '1760000100', type: 'text', text: { body: text } }],
  } }] }],
});
const drain = async () => (await import('./webhook')).drainWebhooks(5_000);
const chatOf = (waId: string) => {
  const customer = fake.rows('customers').find((c) => c.wa_id === waId)!;
  return fake.rows('conversations').find((c) => c.customer_id === customer.id)!;
};

describe('a reply the merchant sends from the WhatsApp Business app', () => {
  it('an echo of a message we sent ourselves is ignored: the bot must never pause itself', async () => {
    await drain();
    const ours = fake.rows('messages').find((m) => m.direction === 'outbound' && m.sender === 'bot')!;
    const count = fake.rows('messages').length;
    const body = echo(ours.wa_message_id, '923001234567', ours.body);
    expect((await post(body, sign(body))).statusCode).toBe(200);
    await drain();
    expect(fake.rows('messages')).toHaveLength(count);
    expect(chatOf('923001234567').status).toBe('bot_active');
  });

  it('is filed in the chat as the merchant’s message and pauses the bot there', async () => {
    await drain();
    const stateBefore = chatOf('923001234567').current_state;
    const usageBefore = JSON.stringify(fake.rows('message_usage'));
    const body = echo('wamid.echo.1', '923001234567', 'ji bhai, main dekhta hoon');
    expect((await post(body, sign(body))).statusCode).toBe(200);
    await drain();
    expect(fake.rows('webhook_events').find((e) => e.event_id === 'wamid.echo.1')).toMatchObject({ status: 'processed', payload: null });
    expect(fake.rows('messages').at(-1)).toMatchObject({ direction: 'outbound', sender: 'agent', type: 'text', body: 'ji bhai, main dekhta hoon', wa_message_id: 'wamid.echo.1' });
    expect(chatOf('923001234567')).toMatchObject({ status: 'human_takeover', current_state: 'handoff' });
    expect(chatOf('923001234567').context.resume_state).toBe(stateBefore);
    expect(JSON.stringify(fake.rows('message_usage'))).toBe(usageBefore); // free, and not sent by us: never on the meter
  });

  it('after it, the buyer’s next message is stored and the bot stays silent', async () => {
    const repliesBefore = sent.texts.length;
    const unreadBefore = chatOf('923001234567').unread_count ?? 0;
    const body = payload('wamid.4', 'kitne ka hai');
    expect((await post(body, sign(body))).statusCode).toBe(200);
    await drain();
    expect(sent.texts).toHaveLength(repliesBefore);
    expect(chatOf('923001234567').unread_count).toBe(unreadBefore + 1);
  });

  it('Meta redelivering it files it once', async () => {
    const count = fake.rows('messages').length;
    const body = echo('wamid.echo.1', '923001234567', 'ji bhai, main dekhta hoon');
    expect((await post(body, sign(body))).statusCode).toBe(200);
    await drain();
    expect(fake.rows('messages')).toHaveLength(count);
  });

  it('to someone who never wrote to the shop: the chat starts paused, they are not opted in, and nothing is sent', async () => {
    const repliesBefore = sent.texts.length;
    const body = echo('wamid.echo.2', '923004444444', 'salam, aap ka order ready hai');
    expect((await post(body, sign(body))).statusCode).toBe(200);
    await drain();
    const customer = fake.rows('customers').find((c) => c.wa_id === '923004444444')!;
    expect(customer.wa_opt_in_status ?? 'unknown').toBe('unknown');
    expect(chatOf('923004444444')).toMatchObject({ merchant_id: 'M1', status: 'human_takeover', current_state: 'handoff' });
    // Their 24-hour reply window was never opened, so the portal must not offer a free-form reply.
    expect(new Date(chatOf('923004444444').window_expires_at).getTime()).toBeLessThanOrEqual(Date.now());
    expect(sent.texts).toHaveLength(repliesBefore);
  });
});

describe('a number that is also on the WhatsApp Business app', () => {
  it('a new contact’s greeting gets the plain line: the number’s flag reaches the bot', async () => {
    fake.add('merchants', { id: 'M2', business_name: 'Bilal Traders', status: 'active', phone: '923008888888', settings: { botEnabled: true }, bot_persona: {}, negotiation_defaults: {}, business_hours: null });
    fake.add('whatsapp_numbers', { id: 'num-2', merchant_id: 'M2', phone_number_id: 'PN2', status: 'connected', on_business_app: true });
    const repliesBefore = sent.texts.length;
    const body = payload('wamid.app.1', 'salam').replace('"phone_number_id":"PN1"', '"phone_number_id":"PN2"');
    expect((await post(body, sign(body))).statusCode).toBe(200);
    await drain();
    expect(sent.texts.slice(repliesBefore).map((t) => t.body)).toEqual(['Ji! Kaise madad kar sakta hoon?']);
  });
});
