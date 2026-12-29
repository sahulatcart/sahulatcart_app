'use client';
import { useEffect, useState } from 'react';
import { Banknote, ChevronDown, Handshake, Percent, Receipt, ShoppingBag, Wallet, type LucideIcon } from 'lucide-react';
import AppShell, { PageHead } from '../../components/AppShell';
import { ColumnChart, Donut, Legend, RankedBars, type Series } from '../../components/Charts';
import { useToast } from '../../components/Toast';
import { apiJson, rs } from '../../lib/api';
import { rsShort } from '../../lib/format';

/** The report from GET /api/v1/admin/analytics?days=… (backend/src/lib/analytics.ts says how each chat is counted). */
interface Report {
  days: number; bucketDays: 1 | 7;
  totalOrders: number; collectedRevenue: number; returnCancelRate: number; salesRevenue: number; avgOrderValue: number;
  codVsBank: { cod: number; bank: number }; negotiationWinRate: number; avgDiscountPct: number; negotiationsAgreed: number;
  chats: { decided: number; closed: number; quiet: number; lost: number; open: number; lostWhy: { handedOver: number; cancelled: number } };
  series: { date: string; closed: number; quiet: number; lost: number; orders: number; sales: number }[];
  topProducts: { name: string; units: number; revenue: number }[];
}

const PERIODS = [{ days: 7, label: 'Last 7 days' }, { days: 30, label: 'Last 30 days' }, { days: 91, label: 'Last 13 weeks' }] as const;
// Fixed order and fixed colours: a chat outcome keeps its colour on every chart of this page.
const OUTCOMES: Series[] = [
  { key: 'closed', name: 'Sale closed', color: '--chart-won' },
  { key: 'quiet', name: 'Did not come back', color: '--chart-quiet' },
  { key: 'lost', name: 'Sale not made', color: '--chart-lost' },
];
const SALES: Series[] = [{ key: 'sales', name: 'Sales', color: '--chart-1' }];

const Stat = ({ Icon, k, v, sub }: { Icon: LucideIcon; k: string; v: string | number; sub?: string }) => (
  <div className="stat"><div className="ico"><Icon aria-hidden /></div><div className="k">{k}</div><div className="v">{v}</div>{sub && <div className="hint">{sub}</div>}</div>
);
// The report's dates are Pakistan calendar days ("2026-12-29"); read as UTC so no time zone can shift them.
const cal = (date: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(new Date(`${date}T00:00:00Z`));
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-PK')} ${n === 1 ? one : many}`;

export default function Analytics() {
  const toast = useToast();
  const [days, setDays] = useState<number>(30);
  const [a, setA] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setBusy(true);
    apiJson<Report>(`/api/v1/admin/analytics?days=${days}`)
      .then((r) => { if (live) setA(r); })
      .catch(() => { if (live) toast('Could not load analytics', 'error'); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [days, toast]);

  const filter = (
    <div className="row gap-1 mb-2" role="group" aria-label="Period">
      {PERIODS.map((p) => <button key={p.days} type="button" className="chip" aria-pressed={days === p.days} onClick={() => setDays(p.days)}>{p.label}</button>)}
    </div>
  );
  if (!a) return <AppShell><PageHead title="Analytics" sub="What the bot did with your chats, and what you sold" />{filter}<div className="stats">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 112 }} />)}</div></AppShell>;
  // The portal and the backend deploy a minute or two apart: an older backend answers without the charts' data.
  if (!a.series || !a.chats) return <AppShell><PageHead title="Analytics" sub="What the bot did with your chats, and what you sold" /><div className="card pad hint">Analytics is being updated. Reload this page in a minute.</div></AppShell>;

  const weekly = a.bucketDays === 7;
  const rows = (pick: (d: Report['series'][number]) => number[]) => a.series.map((d) => ({
    key: d.date,
    tick: cal(d.date, { day: 'numeric', month: 'short' }),
    title: weekly ? `Week from ${cal(d.date, { day: 'numeric', month: 'short' })}` : cal(d.date, { weekday: 'short', day: 'numeric', month: 'short' }),
    values: pick(d),
  }));
  const c = a.chats;
  const lostHint = [c.lostWhy.handedOver ? `${c.lostWhy.handedOver} handed to you` : '', c.lostWhy.cancelled ? `${c.lostWhy.cancelled} cancelled or returned` : ''].filter(Boolean).join(', ');
  const parts = [
    { ...OUTCOMES[0]!, value: c.closed, hint: 'The bot took the order' },
    { ...OUTCOMES[1]!, value: c.quiet, hint: 'No order, and silent for over 24 hours' },
    { ...OUTCOMES[2]!, value: c.lost, hint: lostHint || 'Handed to you, or the order was cancelled' },
  ];
  const cancelled = Math.round((a.returnCancelRate / 100) * a.totalOrders);
  const payTotal = a.codVsBank.cod + a.codVsBank.bank;
  const pct = (n: number) => (payTotal ? Math.round((n / payTotal) * 100) : 0);
  const per = weekly ? 'week' : 'day';

  return (
    <AppShell>
      <PageHead title="Analytics" sub="What the bot did with your chats, and what you sold" />
      {filter}

      <div className={busy ? 'is-loading' : undefined}>
        <div className="eyebrow">What the bot did</div>
        <div className="grid-2">
          <div className="card pad">
            <h2 className="m0">How the chats ended</h2>
            <p className="hint mt-1 mb-2">{c.decided ? `${plural(c.decided, 'buyer', 'buyers')} asked about buying. The bot closed ${Math.round((c.closed / c.decided) * 100)}% of them.` : 'Every buyer who asked about buying, by how the chat ended.'}</p>
            <Donut parts={parts} unit={c.decided === 1 ? 'chat' : 'chats'} label="How the chats ended" empty="No chat has ended in this period yet." />
            <p className="hint mt-2 mb-0">{c.open ? `${plural(c.open, 'chat is', 'chats are')} still going and not counted yet. ` : ''}Chats where nobody asked about buying are left out.</p>
          </div>
          <div className="card pad">
            <h2 className="m0">Chats by {per}</h2>
            <p className="hint mt-1 mb-2">Each chat is counted once, on the {per} it ended.</p>
            <ColumnChart label={`Chats by ${per}, by how they ended`} rows={rows((d) => [d.closed, d.quiet, d.lost])} series={OUTCOMES} empty="No chat has ended in this period yet." />
            {c.decided > 0 && <Legend series={OUTCOMES} />}
          </div>
        </div>

        <div className="eyebrow">Sales</div>
        <div className="stats">
          <Stat Icon={ShoppingBag} k="Orders placed" v={a.totalOrders.toLocaleString('en-PK')} sub={cancelled ? `${cancelled} cancelled or returned (${a.returnCancelRate}%)` : 'None cancelled or returned'} />
          <Stat Icon={Banknote} k="Sales" v={rs(a.salesRevenue)} sub="Orders that still stand" />
          <Stat Icon={Wallet} k="Collected" v={rs(a.collectedRevenue)} sub="Verified or cash collected" />
          <Stat Icon={Receipt} k="Average order" v={rs(a.avgOrderValue)} />
        </div>
        <div className="grid-2 mt-2">
          <div className="card pad">
            <h2 className="m0">Sales by {per}</h2>
            <p className="hint mt-1 mb-2">Orders that still stand, on the {per} they were placed.</p>
            <ColumnChart label={`Sales by ${per}`} rows={rows((d) => [d.sales])} series={SALES} fmt={rs} tickFmt={rsShort} empty="No sales in this period yet." />
          </div>
          <div className="card pad">
            <h2 className="m0">Top products</h2>
            <p className="hint mt-1 mb-2">By money, from orders that still stand.</p>
            <RankedBars label="Top products by sales" rows={a.topProducts.map((p) => ({ key: p.name, name: p.name, sub: `${p.units.toLocaleString('en-PK')} sold`, value: p.revenue }))} fmt={rs} empty="No products sold in this period yet." />
          </div>
        </div>

        <div className="eyebrow">Bargaining</div>
        <div className="stats">
          <Stat Icon={Handshake} k="Win rate" v={`${a.negotiationWinRate}%`} sub="Of haggles that ended" />
          <Stat Icon={Percent} k="Average discount" v={`${a.avgDiscountPct}%`} sub="Off list price, on agreed deals" />
          <Stat Icon={Handshake} k="Deals agreed" v={a.negotiationsAgreed.toLocaleString('en-PK')} />
        </div>

        <div className="eyebrow">Payment mix</div>
        <div className="card pad">
          {payTotal === 0 ? (
            <div className="hint">No placed orders in this period, so there&apos;s no payment mix to show.</div>
          ) : (
            <>
              <div className="bar" role="img" aria-label={`Cash on delivery ${pct(a.codVsBank.cod)} percent, bank transfer ${pct(a.codVsBank.bank)} percent`}>
                <span style={{ width: `${pct(a.codVsBank.cod)}%`, background: 'var(--brand)' }} />
                <span style={{ width: `${pct(a.codVsBank.bank)}%`, background: 'var(--chart-2)' }} />
              </div>
              <div className="legend num">
                <span><span className="sw" style={{ background: 'var(--brand)' }} />Cash on delivery — <strong>{a.codVsBank.cod}</strong> ({pct(a.codVsBank.cod)}%)</span>
                <span><span className="sw" style={{ background: 'var(--chart-2)' }} />Bank transfer — <strong>{a.codVsBank.bank}</strong> ({pct(a.codVsBank.bank)}%)</span>
              </div>
            </>
          )}
        </div>

        <details className="card section mt-2">
          <summary><div><h2>The numbers as a table</h2><div className="hint">One row a {per}, newest first</div></div><ChevronDown className="chev" aria-hidden /></summary>
          <div className="table-wrap">
            <table>
              <thead><tr><th>{weekly ? 'Week from' : 'Day'}</th><th className="num">Sale closed</th><th className="num">Did not come back</th><th className="num">Sale not made</th><th className="num">Orders</th><th className="num">Sales</th></tr></thead>
              <tbody>
                {[...a.series].reverse().map((d) => (
                  <tr key={d.date}><td className="nowrap">{cal(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}</td><td className="num">{d.closed}</td><td className="num">{d.quiet}</td><td className="num">{d.lost}</td><td className="num">{d.orders}</td><td className="num">{rs(d.sales)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    </AppShell>
  );
}
