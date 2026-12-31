'use client';
import type { LucideIcon } from 'lucide-react';
import { ColumnChart, Donut, Legend, RankedBars, type Series } from './Charts';
import { rs } from '../lib/api';
import { rsShort } from '../lib/format';

/** What the Analytics and Website pages share. backend/src/lib/analytics.ts says how each chat is counted. */
export interface Report {
  days: number; bucketDays: 1 | 7;
  totalOrders: number; collectedRevenue: number; returnCancelRate: number; salesRevenue: number; avgOrderValue: number;
  codVsBank: { cod: number; bank: number }; negotiationWinRate: number; avgDiscountPct: number; negotiationsAgreed: number;
  chats: { decided: number; closed: number; quiet: number; lost: number; open: number; lostWhy: { handedOver: number; cancelled: number } };
  series: { date: string; closed: number; quiet: number; lost: number; orders: number; sales: number }[];
  topProducts: { name: string; units: number; revenue: number }[];
}

const PERIODS = [{ days: 7, label: 'Last 7 days' }, { days: 30, label: 'Last 30 days' }, { days: 91, label: 'Last 13 weeks' }] as const;
// Fixed order and fixed colours: a chat outcome keeps its colour on every chart.
const OUTCOMES: Series[] = [
  { key: 'closed', name: 'Sale closed', color: '--chart-won' },
  { key: 'quiet', name: 'Did not come back', color: '--chart-quiet' },
  { key: 'lost', name: 'Sale not made', color: '--chart-lost' },
];
const SALES: Series[] = [{ key: 'sales', name: 'Sales', color: '--chart-1' }];

// The report's dates are Pakistan calendar days ("2026-12-29"); read as UTC so no time zone can shift them.
export const cal = (date: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(new Date(`${date}T00:00:00Z`));
export const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-PK')} ${n === 1 ? one : many}`;
export const perOf = (a: Report) => (a.bucketDays === 7 ? 'week' : 'day');

export const Stat = ({ Icon, k, v, sub }: { Icon: LucideIcon; k: string; v: string | number; sub?: string }) => (
  <div className="stat"><div className="ico"><Icon aria-hidden /></div><div className="k">{k}</div><div className="v">{v}</div>{sub && <div className="hint">{sub}</div>}</div>
);

export function PeriodChips({ days, onPick }: { days: number; onPick: (days: number) => void }) {
  return (
    <div className="row gap-1 mb-2" role="group" aria-label="Period">
      {PERIODS.map((p) => <button key={p.days} type="button" className="chip" aria-pressed={days === p.days} onClick={() => onPick(p.days)}>{p.label}</button>)}
    </div>
  );
}

const rows = (a: Report, pick: (d: Report['series'][number]) => number[]) => a.series.map((d) => ({
  key: d.date,
  tick: cal(d.date, { day: 'numeric', month: 'short' }),
  title: a.bucketDays === 7 ? `Week from ${cal(d.date, { day: 'numeric', month: 'short' })}` : cal(d.date, { weekday: 'short', day: 'numeric', month: 'short' }),
  values: pick(d),
}));

export function ChatsEnded({ a }: { a: Report }) {
  const c = a.chats;
  const lostHint = [c.lostWhy.handedOver ? `${c.lostWhy.handedOver} handed to you` : '', c.lostWhy.cancelled ? `${c.lostWhy.cancelled} cancelled or returned` : ''].filter(Boolean).join(', ');
  const parts = [
    { ...OUTCOMES[0]!, value: c.closed, hint: 'The bot took the order' },
    { ...OUTCOMES[1]!, value: c.quiet, hint: 'No order, and silent for over 24 hours' },
    { ...OUTCOMES[2]!, value: c.lost, hint: lostHint || 'Handed to you, or the order was cancelled' },
  ];
  return (
    <div className="card pad">
      <h2 className="m0">How the chats ended</h2>
      <p className="hint mt-1 mb-2">{c.decided ? `${plural(c.decided, 'buyer', 'buyers')} asked about buying. The bot closed ${Math.round((c.closed / c.decided) * 100)}% of them.` : 'Every buyer who asked about buying, by how the chat ended.'}</p>
      <Donut parts={parts} unit={c.decided === 1 ? 'chat' : 'chats'} label="How the chats ended" empty="No chat has ended in this period yet." />
      <p className="hint mt-2 mb-0">{c.open ? `${plural(c.open, 'chat is', 'chats are')} still going and not counted yet. ` : ''}Chats where nobody asked about buying are left out.</p>
    </div>
  );
}

export function ChatsByDay({ a }: { a: Report }) {
  const per = perOf(a);
  return (
    <div className="card pad">
      <h2 className="m0">Chats by {per}</h2>
      <p className="hint mt-1 mb-2">Each chat is counted once, on the {per} it ended.</p>
      <ColumnChart label={`Chats by ${per}, by how they ended`} rows={rows(a, (d) => [d.closed, d.quiet, d.lost])} series={OUTCOMES} empty="No chat has ended in this period yet." />
      {a.chats.decided > 0 && <Legend series={OUTCOMES} />}
    </div>
  );
}

export function SalesByDay({ a }: { a: Report }) {
  const per = perOf(a);
  return (
    <div className="card pad">
      <h2 className="m0">Sales by {per}</h2>
      <p className="hint mt-1 mb-2">Orders that still stand, on the {per} they were placed.</p>
      <ColumnChart label={`Sales by ${per}`} rows={rows(a, (d) => [d.sales])} series={SALES} fmt={rs} tickFmt={rsShort} empty="No sales in this period yet." />
    </div>
  );
}

export function TopProducts({ a }: { a: Report }) {
  return (
    <div className="card pad">
      <h2 className="m0">Top products</h2>
      <p className="hint mt-1 mb-2">By money, from orders that still stand.</p>
      <RankedBars label="Top products by sales" rows={a.topProducts.map((p) => ({ key: p.name, name: p.name, sub: `${p.units.toLocaleString('en-PK')} sold`, value: p.revenue }))} fmt={rs} empty="No products sold in this period yet." />
    </div>
  );
}
