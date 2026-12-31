'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Banknote, Globe, MessageSquareText, MessagesSquare, Settings, ShoppingBag } from 'lucide-react';
import AppShell, { EmptyState, PageHead, PaymentPill, StatusPill } from '../../components/AppShell';
import { RankedBars } from '../../components/Charts';
import { ChatsEnded, PeriodChips, plural, SalesByDay, Stat, TopProducts, type Report } from '../../components/ReportParts';
import { useToast } from '../../components/Toast';
import { api, dt, rs } from '../../lib/api';
import { phone } from '../../lib/format';

/** GET /api/v1/admin/website-bot/report: the Analytics report for the chats on the shop's own websites. */
interface WebsiteReport extends Report {
  visitors: { all: number; byBot: number };
  messages: { used: number; limit: number; extra: number };
  sites: { host: string | null; chats: number; orders: number; sales: number }[];
  orders: { id: string; number: string; placedAt: string; status: string; paymentStatus: string; total: number; name: string | null; phone: string | null; items: string; host: string | null }[];
}
const n = (x: number) => x.toLocaleString('en-PK');
const siteName = (host: string | null) => host ?? 'Test page';

/** What the bot did on the shop's websites, and what it sold there. In the menu only for a shop the founders opened. */
export default function Website() {
  const toast = useToast();
  const [days, setDays] = useState<number>(30);
  const [a, setA] = useState<WebsiteReport | null>(null);
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setBusy(true);
    api(`/api/v1/admin/website-bot/report?days=${days}`)
      .then(async (r) => {
        if (!live) return;
        if (r.ok) return setA((await r.json()) as WebsiteReport);
        const { error } = (await r.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
        if (error?.code === 'website_bot_locked') setLocked(true);
        else toast(error?.message ?? 'Could not load this page', 'error');
      })
      .catch(() => { if (live) toast('No connection. Try again.', 'error'); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [days, toast]);

  const head = <PageHead title="Website" sub="What the bot did on your own websites, and what it sold there" action={<Link href="/settings" className="btn ghost sm"><Settings aria-hidden /> Website bot settings</Link>} />;
  if (locked) return <AppShell>{head}<div className="card"><EmptyState icon={Globe} title="The website bot is not open for your shop" hint="Settings shows how to get it." /></div></AppShell>;
  if (!a) return <AppShell>{head}<div className="stats">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 112 }} />)}</div></AppShell>;

  const many = a.sites.length > 1;
  const cancelled = Math.round((a.returnCancelRate / 100) * a.totalOrders);
  return (
    <AppShell>
      {head}
      <PeriodChips days={days} onPick={setDays} />
      <div className={busy ? 'is-loading' : undefined}>
        <div className="stats">
          <Stat Icon={MessagesSquare} k="Chats" v={n(a.visitors.all)} sub={a.visitors.all ? `${n(a.visitors.byBot)} handled by the bot alone` : 'Nobody has written yet'} />
          <Stat Icon={ShoppingBag} k="Orders placed" v={n(a.totalOrders)} sub={cancelled ? `${cancelled} cancelled or returned` : 'None cancelled or returned'} />
          <Stat Icon={Banknote} k="Sales" v={rs(a.salesRevenue)} sub="Orders that still stand" />
          <Stat Icon={MessageSquareText} k="Messages this month" v={`${n(a.messages.used)} of ${n(a.messages.limit)}`} sub={`${n(a.messages.extra)} extra left`} />
        </div>

        <div className="grid-2 mt-2">
          <ChatsEnded a={a} />
          <SalesByDay a={a} />
        </div>

        <div className="card mt-2">
          <div className="card-head"><div><h2>Orders from your website</h2><div className="desc">{a.totalOrders > a.orders.length ? `The newest ${a.orders.length} of ${n(a.totalOrders)}` : 'Newest first'}</div></div></div>
          {!a.orders.length ? <EmptyState icon={ShoppingBag} title="No website orders in this period" hint="They appear here as soon as the bot closes a sale on your website." /> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Status</th><th className="num">Total</th></tr></thead>
                <tbody>
                  {a.orders.map((o) => (
                    <tr key={o.id}>
                      <td><Link href={`/orders/${o.id}`} className="link mono">{o.number}</Link><div className="hint nowrap">{dt(o.placedAt)}</div>{many && <div className="hint">{siteName(o.host)}</div>}</td>
                      <td><div className="strong">{o.name || '—'}</div><div className="hint mono nowrap">{phone(o.phone)}</div></td>
                      <td>{o.items}</td>
                      <td><div className="stack-sm"><StatusPill status={o.status} /><PaymentPill status={o.paymentStatus} /></div></td>
                      <td className="num strong">{rs(o.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="grid-2 mt-2">
          <TopProducts a={a} />
          {many && (
            <div className="card pad">
              <h2 className="m0">By website</h2>
              <p className="hint mt-1 mb-2">Sales from each of your websites.</p>
              <RankedBars label="Sales by website" rows={a.sites.map((s) => ({ key: siteName(s.host), name: siteName(s.host), sub: `${plural(s.orders, 'order', 'orders')}, ${plural(s.chats, 'chat', 'chats')}`, value: s.sales }))} fmt={rs} empty="No sales in this period yet." />
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
