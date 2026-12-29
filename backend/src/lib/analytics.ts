// The Analytics page's report: what became of the chats the bot handled, sales by day, top
// products, for one period. `buildReport()` is pure (rows in, numbers out) so it is tested without a
// database; `loadReport()` reads the rows.
//
// The three outcomes of a chat, in the owner's words (2026-12-29): the bot closed the sale, the
// buyer did not come back, or the sale was not made.
//   closed  the chat has an order placed in the period that was not cancelled or returned
//   lost    its orders in the period were all cancelled or returned, or the chat is with the
//           merchant (handed over or taken over) and no order came of it
//   quiet   no order, the bot still has the chat, and the buyer has written nothing for 24 hours:
//           WhatsApp's window has closed (`window_expires_at`), so the bot cannot write first
//   open    no order yet and the window still open: still talking, so not an outcome
// Two kinds of chat are left out: one still in `greeting` (nobody asked about buying; on a number
// that is also on the WhatsApp Business app these are the merchant's friends), and one in
// `completed` with no order in the period (talk about an older order, not a new sale).
import type { SupabaseClient } from '@supabase/supabase-js';
import { startOfTodayKarachi } from './hours';
import { karachiDate } from './usage';

const DAY = 86_400_000;
const WINDOW_MS = 24 * 60 * 60_000;
/** The periods the page offers. 91 days is 13 whole weeks, shown one bar a week. */
export const REPORT_DAYS = [7, 30, 91] as const;
export type ReportDays = (typeof REPORT_DAYS)[number];
export const isReportDays = (n: number): n is ReportDays => (REPORT_DAYS as readonly number[]).includes(n);

const DEAD = ['cancelled', 'returned'];

export interface OrderRow { id: string; conversation_id: string | null; status: string; payment_method: string; payment_status: string; total: number; placed_at: string | null; created_at: string }
export interface ChatRow { id: string; status: string; current_state: string; last_message_at: string | null; window_expires_at?: string | null }
export interface NegotiationRow { status: string; list_price: number; agreed_price: number | null }
export interface ItemRow { order_id: string; name_snapshot: string; quantity: number; line_total: number }

export interface Report {
  days: ReportDays;
  from: string;
  bucketDays: 1 | 7;
  totalOrders: number; grossRevenue: number; collectedRevenue: number; returnCancelRate: number;
  salesRevenue: number; avgOrderValue: number;
  codVsBank: { cod: number; bank: number };
  negotiationWinRate: number; avgDiscountPct: number; negotiationsAgreed: number;
  chats: { decided: number; closed: number; quiet: number; lost: number; open: number; lostWhy: { handedOver: number; cancelled: number } };
  series: { date: string; closed: number; quiet: number; lost: number; orders: number; sales: number }[];
  topProducts: { name: string; units: number; revenue: number }[];
}

/** 00:00 Pakistan time on the first day of the period: `days` whole days ending today. */
export const periodStart = (days: ReportDays, now: Date = new Date()): Date => new Date(new Date(startOfTodayKarachi(now)).getTime() - (days - 1) * DAY);

const pct1 = (n: number, of: number): number => (of ? Math.round((n / of) * 1000) / 10 : 0);
const at = (o: OrderRow): number => new Date(o.placed_at ?? o.created_at).getTime();

export function buildReport(input: { days: ReportDays; now: Date; orders: OrderRow[]; chats: ChatRow[]; negotiations: NegotiationRow[]; items: ItemRow[] }): Report {
  const { days, now } = input;
  const from = periodStart(days, now).getTime();
  const bucketDays: 1 | 7 = days > 31 ? 7 : 1;
  const series: Report['series'] = Array.from({ length: days / bucketDays }, (_, i) => ({ date: karachiDate(new Date(from + i * bucketDays * DAY)), closed: 0, quiet: 0, lost: 0, orders: 0, sales: 0 }));
  const bucket = (ms: number) => series[Math.min(series.length - 1, Math.floor((ms - from) / (bucketDays * DAY)))];

  const orders = input.orders.filter((o) => at(o) >= from);
  const live = orders.filter((o) => !DEAD.includes(o.status));
  for (const o of live) {
    const b = bucket(at(o))!;
    b.orders += 1;
    b.sales += o.total;
  }

  // One outcome per chat. An order with no chat row (the chat was deleted) still counts as a sale.
  const byChat = new Map<string, OrderRow[]>();
  const loose: OrderRow[] = [];
  for (const o of orders) {
    if (!o.conversation_id) { loose.push(o); continue; }
    byChat.set(o.conversation_id, [...(byChat.get(o.conversation_id) ?? []), o]);
  }
  const chats = { decided: 0, closed: 0, quiet: 0, lost: 0, open: 0, lostWhy: { handedOver: 0, cancelled: 0 } };
  const count = (what: 'closed' | 'quiet' | 'lost', ms: number) => {
    chats[what] += 1;
    chats.decided += 1;
    if (ms >= from) bucket(ms)![what] += 1;
  };
  const seen = new Set<string>();
  for (const c of input.chats) {
    seen.add(c.id);
    const mine = byChat.get(c.id) ?? [];
    const sold = mine.filter((o) => !DEAD.includes(o.status));
    const last = c.last_message_at ? new Date(c.last_message_at).getTime() : 0;
    if (sold.length) { count('closed', Math.max(...sold.map(at))); continue; }
    if (mine.length) { chats.lostWhy.cancelled += 1; count('lost', Math.max(...mine.map(at))); continue; }
    if (last < from || c.current_state === 'greeting' || c.current_state === 'completed') continue;
    if (c.status === 'human_takeover' || c.current_state === 'handoff') { chats.lostWhy.handedOver += 1; count('lost', last); continue; }
    // The window runs from the buyer's own last message; `last_message_at` also moves when the merchant writes.
    const windowEnd = c.window_expires_at ? new Date(c.window_expires_at).getTime() : last + WINDOW_MS;
    if (now.getTime() >= windowEnd) count('quiet', last);
    else chats.open += 1;
  }
  for (const [id, mine] of byChat) {
    if (seen.has(id)) continue;
    const sold = mine.filter((o) => !DEAD.includes(o.status));
    if (sold.length) count('closed', Math.max(...sold.map(at)));
    else { chats.lostWhy.cancelled += 1; count('lost', Math.max(...mine.map(at))); }
  }
  for (const o of loose) {
    if (!DEAD.includes(o.status)) count('closed', at(o));
    else { chats.lostWhy.cancelled += 1; count('lost', at(o)); }
  }

  const liveIds = new Set(live.map((o) => o.id));
  const products = new Map<string, { name: string; units: number; revenue: number }>();
  for (const i of input.items) {
    if (!liveIds.has(i.order_id)) continue;
    const p = products.get(i.name_snapshot) ?? { name: i.name_snapshot, units: 0, revenue: 0 };
    p.units += i.quantity;
    p.revenue += i.line_total;
    products.set(i.name_snapshot, p);
  }

  const agreed = input.negotiations.filter((n) => n.status === 'agreed');
  const done = input.negotiations.filter((n) => n.status === 'agreed' || n.status === 'rejected');
  const salesRevenue = live.reduce((s, o) => s + o.total, 0);
  return {
    days,
    from: new Date(from).toISOString(),
    bucketDays,
    totalOrders: orders.length,
    grossRevenue: orders.reduce((s, o) => s + o.total, 0),
    collectedRevenue: orders.filter((o) => o.payment_status === 'verified' || o.payment_status === 'cod_collected').reduce((s, o) => s + o.total, 0),
    returnCancelRate: pct1(orders.length - live.length, orders.length),
    salesRevenue,
    avgOrderValue: live.length ? Math.round(salesRevenue / live.length) : 0,
    codVsBank: { cod: orders.filter((o) => o.payment_method === 'cod').length, bank: orders.filter((o) => o.payment_method === 'bank_transfer').length },
    negotiationWinRate: pct1(agreed.length, done.length),
    avgDiscountPct: agreed.length ? Math.round((agreed.reduce((s, n) => s + (n.list_price ? 1 - (n.agreed_price ?? n.list_price) / n.list_price : 0), 0) / agreed.length) * 1000) / 10 : 0,
    negotiationsAgreed: agreed.length,
    chats,
    series,
    topProducts: [...products.values()].sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name)).slice(0, 5),
  };
}

// Supabase returns at most 1,000 rows a request, silently. A busy shop passes that in a quarter, so
// every read here pages until a short page comes back (and stops at 20,000 rows, logged by the caller).
const PAGE = 1000;
const MAX_PAGES = 20;
type Page = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
async function all<T>(page: (from: number, to: number) => Page): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < MAX_PAGES; i++) {
    const { data, error } = await page(i * PAGE, i * PAGE + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if ((data ?? []).length < PAGE) break;
  }
  return out;
}

const IDS = 150; // order ids per request: an `in (…)` filter travels in the URL

export async function loadReport(db: SupabaseClient, merchantId: string, days: ReportDays, now: Date = new Date()): Promise<Report> {
  const from = periodStart(days, now).toISOString();
  const [orders, chats, negotiations] = await Promise.all([
    all<OrderRow>((a, b) => db.from('orders').select('id, conversation_id, status, payment_method, payment_status, total, placed_at, created_at').eq('merchant_id', merchantId).not('order_number', 'is', null).gte('placed_at', from).order('id').range(a, b)),
    all<ChatRow>((a, b) => db.from('conversations').select('id, status, current_state, last_message_at, window_expires_at').eq('merchant_id', merchantId).gte('last_message_at', from).order('id').range(a, b)),
    all<NegotiationRow>((a, b) => db.from('negotiations').select('status, list_price, agreed_price').eq('merchant_id', merchantId).gte('updated_at', from).order('id').range(a, b)),
  ]);
  const ids = orders.map((o) => o.id);
  const items: ItemRow[] = [];
  for (let i = 0; i < ids.length; i += IDS) {
    items.push(...(await all<ItemRow>((a, b) => db.from('order_items').select('order_id, name_snapshot, quantity, line_total').eq('merchant_id', merchantId).in('order_id', ids.slice(i, i + IDS)).order('id').range(a, b))));
  }
  return buildReport({ days, now, orders, chats, negotiations, items });
}
