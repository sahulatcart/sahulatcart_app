'use client';
import { useEffect, useState } from 'react';
import { Banknote, ChevronDown, Handshake, Percent, Receipt, ShoppingBag, Wallet } from 'lucide-react';
import AppShell, { PageHead } from '../../components/AppShell';
import { cal, ChatsByDay, ChatsEnded, PeriodChips, perOf, SalesByDay, Stat, TopProducts, type Report } from '../../components/ReportParts';
import { useToast } from '../../components/Toast';
import { apiJson, rs } from '../../lib/api';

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

  const filter = <PeriodChips days={days} onPick={setDays} />;
  if (!a) return <AppShell><PageHead title="Analytics" sub="What the bot did with your chats, and what you sold" />{filter}<div className="stats">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 112 }} />)}</div></AppShell>;
  // The portal and the backend deploy a minute or two apart: an older backend answers without the charts' data.
  if (!a.series || !a.chats) return <AppShell><PageHead title="Analytics" sub="What the bot did with your chats, and what you sold" /><div className="card pad hint">Analytics is being updated. Reload this page in a minute.</div></AppShell>;

  const cancelled = Math.round((a.returnCancelRate / 100) * a.totalOrders);
  const payTotal = a.codVsBank.cod + a.codVsBank.bank;
  const pct = (n: number) => (payTotal ? Math.round((n / payTotal) * 100) : 0);
  const per = perOf(a);

  return (
    <AppShell>
      <PageHead title="Analytics" sub="What the bot did with your chats, and what you sold" />
      {filter}

      <div className={busy ? 'is-loading' : undefined}>
        <div className="eyebrow">What the bot did</div>
        <div className="grid-2">
          <ChatsEnded a={a} />
          <ChatsByDay a={a} />
        </div>

        <div className="eyebrow">Sales</div>
        <div className="stats">
          <Stat Icon={ShoppingBag} k="Orders placed" v={a.totalOrders.toLocaleString('en-PK')} sub={cancelled ? `${cancelled} cancelled or returned (${a.returnCancelRate}%)` : 'None cancelled or returned'} />
          <Stat Icon={Banknote} k="Sales" v={rs(a.salesRevenue)} sub="Orders that still stand" />
          <Stat Icon={Wallet} k="Collected" v={rs(a.collectedRevenue)} sub="Verified or cash collected" />
          <Stat Icon={Receipt} k="Average order" v={rs(a.avgOrderValue)} />
        </div>
        <div className="grid-2 mt-2">
          <SalesByDay a={a} />
          <TopProducts a={a} />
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
              <thead><tr><th>{per === 'week' ? 'Week from' : 'Day'}</th><th className="num">Sale closed</th><th className="num">Did not come back</th><th className="num">Sale not made</th><th className="num">Orders</th><th className="num">Sales</th></tr></thead>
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
