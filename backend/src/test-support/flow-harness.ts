// A scripted shop and buyer for the conversation tests: what the model read goes in, WhatsApp
// replies and database rows come out. The mocks themselves are in flow-mocks.ts.
import { FakeDb } from './fake-db';
import { h, resetMocks, type Script } from './flow-mocks';
import type { NormalizedMessage } from '../whatsapp/types';
import { runOrchestrator, type OrchestratorCtx } from '../orchestrator/orchestrator';

export { h } from './flow-mocks';
export type { Script } from './flow-mocks';

export const M = 'merchant-1';
export const WA = '923001112222';
export const ctx: OrchestratorCtx = { merchantId: M, conversationId: 'conversation-1', phoneNumberId: 'pn-1', customerId: 'customer-1', customerWaId: WA };
export let db: FakeDb;
let seq = 0;

/** A shop with one product (Coffee Mug, Rs 800, 3 in stock), two delivery zones and a bank account. */
export function shop(negotiation: Record<string, unknown> = {}): void {
  db = new FakeDb();
  resetMocks();
  db.add('merchants', {
    id: M, business_name: 'Test Shop', bot_persona: {}, settings: { defaultDeliveryCharge: 20000 },
    negotiation_defaults: { maxDiscountPct: 20, concessionSteps: [0.5, 0.8, 1], roundsMax: 3, autoAcceptAtFloor: true, ...negotiation },
  });
  db.add('products', { id: 'mug', merchant_id: M, name: 'Coffee Mug', price: 80000, cost: null, negotiable: true, max_discount_pct: null, min_price: null, stock: 3, track_stock: true, is_active: true, description: null, attributes: {}, images: [] });
  db.add('customers', { id: ctx.customerId, merchant_id: M, wa_id: WA });
  db.add('conversations', { id: ctx.conversationId, merchant_id: M, customer_id: ctx.customerId, whatsapp_number_id: 'num-1', status: 'bot_active', current_state: 'greeting', context: {}, unread_count: 0, window_expires_at: new Date(Date.now() + 86_400_000).toISOString() });
  db.add('whatsapp_numbers', { id: 'num-1', merchant_id: M, phone_number_id: 'pn-1' });
  db.add('delivery_zones', { merchant_id: M, area_name: 'DHA Phase 5', charge: 15000, is_serviceable: true });
  db.add('delivery_zones', { merchant_id: M, area_name: 'Raiwind', charge: 0, is_serviceable: false });
  db.add('bank_accounts', { id: 'bank-1', merchant_id: M, bank_name: 'Meezan Bank', account_title: 'Test Shop', account_number: '0101-555', iban: null, is_default: true, is_active: true });
}

/** A second product, for add-ons and for "which one?". */
export const addCap = () => db.add('products', { id: 'cap', merchant_id: M, name: 'Cap', price: 30000, cost: null, negotiable: true, max_discount_pct: null, min_price: null, stock: 5, track_stock: true, is_active: true, description: null, attributes: {}, images: [] });

type Kind = 'text' | 'image' | 'document' | 'location' | 'audio' | 'order';
const MEDIA: Partial<Record<Kind, Record<string, unknown>>> = {
  image: { image: { id: 'media-1' } },
  document: { document: { id: 'media-2', mime_type: 'application/pdf', filename: 'receipt.pdf' } },
  location: { location: { latitude: 31.47, longitude: 74.41 } },
};

/** Run one inbound message; returns everything the bot sent back, joined. */
async function inbound(msg: Omit<Partial<NormalizedMessage>, 'raw'> & { raw: Record<string, unknown> }, read: Script): Promise<string> {
  h.next = read;
  const from = h.sent.length;
  const id = `in.${++seq}`;
  const type = (msg.type ?? 'text') as NormalizedMessage['type'];
  // The webhook stores the buyer's message before the bot runs; the chat history is read from these rows.
  db.add('messages', { conversation_id: ctx.conversationId, merchant_id: M, direction: 'inbound', sender: 'customer', type, body: msg.text ?? null, wa_message_id: id });
  await runOrchestrator(db.client, ctx, { waMessageId: id, from: WA, type, rawType: type, text: null, profileName: null, ...msg, raw: { ...msg.raw, id, from: WA, type } } as NormalizedMessage);
  return h.sent.slice(from).map((m) => m.body).join('\n');
}

/** The buyer sends a message; `read` is what the model made of it. */
export function say(text: string, read: Script = {}, type: Kind = 'text'): Promise<string> {
  return inbound({ type: type as NormalizedMessage['type'], text: text || null, raw: MEDIA[type] ?? {} }, read);
}

/**
 * The buyer taps a reply button (Meta sends the title as text and the id in the raw payload).
 * `id` is the button's name; the order it belongs to is taken from the last buttons the bot sent,
 * as a real tap would carry it.
 */
export function tap(id: string, title = id): Promise<string> {
  const shown = [...h.sent].reverse().find((m) => m.buttons?.some((b) => b === id || b.startsWith(`${id}:`)));
  const full = shown?.buttons?.find((b) => b === id || b.startsWith(`${id}:`)) ?? id;
  return inbound({ type: 'interactive', text: title, raw: { interactive: { button_reply: { id: full, title } } } }, {});
}

/** A tap that carries exactly this id: a button from an older message, or from before a release. */
export function tapExact(id: string, title = id): Promise<string> {
  return inbound({ type: 'interactive', text: title, raw: { interactive: { button_reply: { id, title } } } }, {});
}

export const convo = () => db.rows('conversations')[0]!;
export const order = () => db.rows('orders').at(-1)!;
export const stock = () => db.rows('products').find((p) => p.id === 'mug')!.stock;
export const notes = () => db.rows('notifications');
export const dha = { name: 'Ali', address: 'House 5, Street 2', area: 'DHA Phase 5', city: 'Lahore', phone: null };

// What the model reads in the usual buyer messages.
export const askPrice = (productQuery: string | null = 'coffee mug', quantity: number | null = null): Script => ({ kind: 'shopping', shop: 'price', productQuery, quantity });
export const buy: Script = { kind: 'shopping', shop: 'order' };
export const offer = (rupees: number | null = null): Script => ({ kind: 'shopping', shop: 'offer', offerPaisa: rupees == null ? null : rupees * 100 });
export const address = (delivery: Partial<typeof dha> = dha): Script => ({ kind: 'shopping', delivery });

/**
 * Quote → agree at the list price → address in DHA Phase 5. Ends at the read-back of the order
 * (Rs 800 + Rs 150 delivery): with both payment methods on, it asks which one.
 */
export async function toPayment(delivery: Partial<typeof dha> = dha): Promise<string> {
  await say('coffee mug kitne ka hai', askPrice());
  await say('theek hai', buy);
  return say('address bhej diya', address(delivery));
}

/** ...and the order placed as Cash on Delivery by a tap on its button. */
export async function placeCod(): Promise<string> {
  await toPayment();
  return tap('pay_cod', 'Cash on Delivery');
}

/** ...or as a bank transfer: placed, the bot is waiting for the screenshot. */
export async function placeBank(): Promise<string> {
  await toPayment();
  return tap('pay_bank', 'Bank Transfer');
}
