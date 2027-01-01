// The Analytics report: what became of each chat, sales by day, top products. Pure rows in, numbers out.
import { describe, it, expect } from 'vitest';
import { FakeDb } from '../test-support/fake-db';
import { buildReport, isReportDays, loadReport, periodStart, type ChatRow, type OrderRow } from './analytics';

// 3 pm on 29 December in Pakistan. The 30-day period starts at 00:00 on 30 November, Pakistan time.
const NOW = new Date('2026-12-29T10:00:00Z');
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
const order = (p: Partial<OrderRow> & { id: string }): OrderRow => ({ conversation_id: null, status: 'confirmed', payment_method: 'cod', payment_status: 'cod_pending', total: 100000, placed_at: ago(2), created_at: ago(3), ...p });
const chat = (p: Partial<ChatRow> & { id: string }): ChatRow => ({ status: 'bot_active', current_state: 'browsing', last_message_at: ago(2), ...p });
const report = (orders: OrderRow[], chats: ChatRow[], days: 7 | 30 | 91 = 30) => buildReport({ days, now: NOW, orders, chats, negotiations: [], items: [] });

describe('the period', () => {
  it('is whole Pakistan days ending today; only 7, 30 and 91 are offered', () => {
    expect(periodStart(7, NOW).toISOString()).toBe('2026-12-22T19:00:00.000Z'); // 00:00 on 23 December, +05:00
    expect(periodStart(30, NOW).toISOString()).toBe('2026-11-29T19:00:00.000Z');
    expect([7, 30, 91, 90, 0, NaN].map(isReportDays)).toEqual([true, true, true, false, false, false]);
  });

  it('30 days is one bar a day, 91 days one bar a week, each starting where the last one ended', () => {
    const d = report([], []);
    expect(d.series).toHaveLength(30);
    expect([d.series[0]!.date, d.series[29]!.date, d.bucketDays]).toEqual(['2026-11-30', '2026-12-29', 1]);
    const w = report([], [], 91);
    expect(w.series).toHaveLength(13);
    expect([w.series[0]!.date, w.series[1]!.date, w.series[12]!.date, w.bucketDays]).toEqual(['2026-09-30', '2026-10-07', '2026-12-23', 7]);
  });
});

describe('what became of a chat', () => {
  it('closed: an order was placed and still stands, whoever holds the chat now', () => {
    const r = report([order({ id: 'o1', conversation_id: 'c1' })], [chat({ id: 'c1', status: 'human_takeover', current_state: 'handoff' })]);
    expect(r.chats).toMatchObject({ decided: 1, closed: 1, quiet: 0, lost: 0, open: 0 });
  });

  it('lost: the order was cancelled or returned, or the chat went to the merchant with no order', () => {
    const r = report(
      [order({ id: 'o1', conversation_id: 'c1', status: 'cancelled' }), order({ id: 'o2', conversation_id: 'c2', status: 'returned' })],
      [chat({ id: 'c1', current_state: 'completed' }), chat({ id: 'c2', current_state: 'completed' }), chat({ id: 'c3', status: 'human_takeover', current_state: 'handoff' }), chat({ id: 'c4', status: 'human_takeover', current_state: 'negotiating' })],
    );
    expect(r.chats).toMatchObject({ decided: 4, closed: 0, lost: 4, lostWhy: { cancelled: 2, handedOver: 2 } });
  });

  it('a cancelled order beside one that stands is still a sale', () => {
    const r = report([order({ id: 'o1', conversation_id: 'c1', status: 'cancelled' }), order({ id: 'o2', conversation_id: 'c1', status: 'delivered' })], [chat({ id: 'c1' })]);
    expect(r.chats).toMatchObject({ closed: 1, lost: 0 });
  });

  it('quiet after 24 hours without an order; still open inside them', () => {
    const r = report([], [chat({ id: 'c1', last_message_at: ago(25) }), chat({ id: 'c2', last_message_at: ago(23) }), chat({ id: 'c3', current_state: 'negotiating', last_message_at: ago(100) })]);
    expect(r.chats).toMatchObject({ decided: 2, quiet: 2, open: 1, closed: 0, lost: 0 });
  });

  it('goes by the buyer\'s own silence: a line from the merchant two hours ago does not reopen the window', () => {
    const r = report([], [chat({ id: 'c1', last_message_at: ago(2), window_expires_at: ago(1) }), chat({ id: 'c2', last_message_at: ago(30), window_expires_at: ago(-1) })]);
    expect(r.chats).toMatchObject({ quiet: 1, open: 1 });
  });

  it('leaves out a chat the merchant has because of a problem: no sale was lost there', () => {
    const r = report([], [chat({ id: 'c1', status: 'human_takeover', current_state: 'handoff', context: { support: true } }), chat({ id: 'c2', status: 'human_takeover', current_state: 'handoff', context: {} })]);
    expect(r.chats).toMatchObject({ decided: 1, lost: 1, lostWhy: { handedOver: 1, cancelled: 0 } });
  });

  it('leaves out a chat where nobody asked about buying, and talk about an older order', () => {
    const r = report([], [chat({ id: 'c1', current_state: 'greeting', last_message_at: ago(50) }), chat({ id: 'c2', current_state: 'completed', last_message_at: ago(50) })]);
    expect(r.chats).toMatchObject({ decided: 0, open: 0 });
  });

  it('an order whose chat is gone, or older than the period, is still counted once', () => {
    const r = report([order({ id: 'o1' }), order({ id: 'o2', conversation_id: 'gone' }), order({ id: 'o3', conversation_id: 'gone', status: 'cancelled' }), order({ id: 'o4', status: 'cancelled' })], []);
    expect(r.chats).toMatchObject({ decided: 3, closed: 2, lost: 1, lostWhy: { cancelled: 1, handedOver: 0 } });
  });
});

describe('the bars', () => {
  it('put each chat on the day it was decided, and each standing order on the day it was placed', () => {
    const r = report(
      [order({ id: 'o1', conversation_id: 'c1', total: 150000, placed_at: ago(2) }), order({ id: 'o2', conversation_id: 'c2', total: 50000, placed_at: ago(30), status: 'cancelled' })],
      [chat({ id: 'c1' }), chat({ id: 'c2', current_state: 'completed' }), chat({ id: 'c3', last_message_at: ago(30) })],
    );
    const [yesterday, today] = [r.series[28]!, r.series[29]!];
    expect(today).toEqual({ date: '2026-12-29', closed: 1, quiet: 0, lost: 0, orders: 1, sales: 150000 });
    expect(yesterday).toEqual({ date: '2026-12-28', closed: 0, quiet: 1, lost: 1, orders: 0, sales: 0 });
    expect(r.series.reduce((n, d) => n + d.closed + d.quiet + d.lost, 0)).toBe(r.chats.decided);
  });

  it('an order placed before the period is not in it', () => {
    const r = report([order({ id: 'o1', placed_at: '2026-11-29T18:59:00.000Z' }), order({ id: 'o2', placed_at: '2026-11-29T19:00:00.000Z' })], []);
    expect([r.totalOrders, r.series[0]!.orders]).toEqual([1, 1]);
  });
});

describe('the figures', () => {
  it('sales leave cancelled and returned orders out; gross keeps them, as before', () => {
    const r = report([
      order({ id: 'o1', total: 100000, payment_status: 'cod_collected' }),
      order({ id: 'o2', total: 300000, payment_method: 'bank_transfer', payment_status: 'verified' }),
      order({ id: 'o3', total: 200000, status: 'cancelled' }),
    ], []);
    expect(r).toMatchObject({ totalOrders: 3, grossRevenue: 600000, collectedRevenue: 400000, salesRevenue: 400000, avgOrderValue: 200000, returnCancelRate: 33.3, codVsBank: { cod: 2, bank: 1 } });
  });

  it('top products: five at most, by money, from orders that stand', () => {
    const items = ([['Mug', 1000], ['Mug', 2500], ['Cap', 3000], ['Bag', 4000], ['Pen', 5000], ['Cup', 6000], ['Hat', 7000]] as const).map(([name_snapshot, line_total]) => ({ order_id: 'o1', name_snapshot, quantity: 1, line_total }));
    const r = buildReport({ days: 30, now: NOW, orders: [order({ id: 'o1' }), order({ id: 'o2', status: 'cancelled' })], chats: [], negotiations: [], items: [...items, { order_id: 'o2', name_snapshot: 'Sofa', quantity: 9, line_total: 9_000_000 }] });
    expect(r.topProducts.map((p) => p.name)).toEqual(['Hat', 'Cup', 'Pen', 'Bag', 'Mug']);
    expect(r.topProducts[4]).toEqual({ name: 'Mug', units: 2, revenue: 3500 }); // Cap, at 3,000, is sixth
  });

  it('bargaining: win rate of the haggles that ended, and the average discount on agreed ones', () => {
    const r = buildReport({ days: 30, now: NOW, orders: [], chats: [], items: [], negotiations: [{ status: 'agreed', list_price: 100000, agreed_price: 90000 }, { status: 'agreed', list_price: 100000, agreed_price: 80000 }, { status: 'rejected', list_price: 100000, agreed_price: null }, { status: 'ongoing', list_price: 100000, agreed_price: null }] });
    expect(r).toMatchObject({ negotiationWinRate: 66.7, avgDiscountPct: 15, negotiationsAgreed: 2 });
  });
});

describe('loadReport', () => {
  it('reads one shop only, past the 1,000 rows one request returns', async () => {
    const db = new FakeDb();
    for (let i = 0; i < 1203; i++) db.add('conversations', { merchant_id: 'M', status: 'bot_active', current_state: 'browsing', last_message_at: ago(30) });
    db.add('conversations', { merchant_id: 'OTHER', status: 'bot_active', current_state: 'browsing', last_message_at: ago(30) });
    const o = db.add('orders', { merchant_id: 'M', conversation_id: null, order_number: 'SC-1', status: 'confirmed', payment_method: 'cod', payment_status: 'cod_pending', total: 80000, placed_at: ago(2), created_at: ago(2) });
    db.add('orders', { merchant_id: 'M', conversation_id: null, order_number: null, status: 'draft', payment_method: 'unset', payment_status: 'unpaid', total: 5000, placed_at: null, created_at: ago(2) });
    db.add('orders', { merchant_id: 'OTHER', conversation_id: null, order_number: 'SC-9', status: 'confirmed', payment_method: 'cod', payment_status: 'cod_pending', total: 999999, placed_at: ago(2), created_at: ago(2) });
    db.add('order_items', { merchant_id: 'M', order_id: o.id, name_snapshot: 'Mug', quantity: 2, line_total: 80000 });
    const r = await loadReport(db.client, 'M', 30, NOW);
    expect(r.chats).toMatchObject({ quiet: 1203, closed: 1 });
    expect(r).toMatchObject({ totalOrders: 1, salesRevenue: 80000, topProducts: [{ name: 'Mug', units: 2, revenue: 80000 }] });
  });
});
