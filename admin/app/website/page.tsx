'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Banknote, Globe, MessageSquareText, MessagesSquare, Settings, ShoppingBag } from 'lucide-react';
import AppShell, { EmptyState, PageHead, PaymentPill, StatusPill } from '../../components/AppShell';
import { RankedBars } from '../../components/Charts';
import { ChatsEnded, PeriodChips, plural, SalesByDay, Stat, TopProducts, type Report } from '../../components/ReportParts';
import { useToast } from '../../components/Toast';
import { WebsiteBotLocked, type WebsiteView } from '../../components/WebsiteBotLocked';
import { api, apiJson, dt, rs } from '../../lib/api';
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

/** Made-up numbers, for the blurred page of a shop that does not have the website bot. */
const EXAMPLE: WebsiteReport = {
  days: 30, bucketDays: 1, totalOrders: 31, collectedRevenue: 0, returnCancelRate: 0, salesRevenue: 14405000, avgOrderValue: 0, codVsBank: { cod: 0, bank: 0 }, negotiationWinRate: 0, avgDiscountPct: 0, negotiationsAgreed: 0,
  chats: { decided: 63, closed: 31, quiet: 27, lost: 5, open: 0, lostWhy: { handedOver: 5, cancelled: 0 } },
  series: Array.from({ length: 30 }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, '0')}`, closed: 0, quiet: 0, lost: 0, orders: 0, sales: ((i * 7) % 11) * 100000 })),
  topProducts: [{ name: 'Lawn Suit', units: 9, revenue: 4050000 }, { name: 'Polo Shirt', units: 8, revenue: 2000000 }],
  visitors: { all: 74, byBot: 69 }, messages: { used: 820, limit: 3000, extra: 0 },
  sites: [{ host: 'your-shop.pk', chats: 74, orders: 31, sales: 14405000 }],
  orders: ['Ahmed', 'Sana', 'Bilal', 'Hina'].map((name, i) => ({ id: String(i), number: `SC-${104 - i}`, placedAt: '2026-01-30T10:00:00Z', status: 'confirmed', paymentStatus: 'cod_pending', total: 275000 + i * 100000, name, phone: '923000000000', items: 'Polo Shirt x1', host: null })),
};

/** What the bot did on the shop's websites, and what it sold there. */
export default function Website() {
  const toast = useToast();
  const [days, setDays] = useState<number>(30);
  const [a, setA] = useState<WebsiteReport | null>(null);
  const [view, setView] = useState<WebsiteView>('open');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setBusy(true);
    api(`/api/v1/admin/website-bot/report?days=${days}`)
      .then(async (r) => {
        if (!live) return;
        if (r.ok) return setA((await r.json()) as WebsiteReport);
        const { error } = (await r.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
        if (error?.code === 'website_bot_locked') setView((await apiJson<{ view: WebsiteView }>('/api/v1/admin/website-bot')).view);
        else toast(error?.message ?? 'Could not load this page', 'error');
      })
      .catch(() => { if (live) toast('No connection. Try again.', 'error'); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [days, toast]);

  const head = <PageHead title="Website" sub="What the bot did on your own websites, and what it sold there" action={<Link href="/settings" className="btn ghost sm"><Settings aria-hidden /> Website bot settings</Link>} />;
  if (view === 'locked') return <AppShell><PageHead title="Website" sub="What the bot does on your own websites, and what it sells there" /><WebsiteBotLocked><Numbers a={EXAMPLE} /></WebsiteBotLocked></AppShell>;
  if (view === 'hidden') return <AppShell><PageHead title="Website" /><div className="card"><EmptyState icon={Globe} title="Nothing here yet" hint="This page is not available for your shop." /></div></AppShell>;
  if (!a) return <AppShell>{head}<div className="stats">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 112 }} />)}</div></AppShell>;
  return (
    <AppShell>
      {head}
      <PeriodChips days={days} onPick={setDays} />
      <div className={busy ? 'is-loading' : undefined}><Numbers a={a} /></div>
    </AppShell>
  );
}

function Numbers({ a }: { a: WebsiteReport }) {
  const many = a.sites.length > 1;
  const cancelled = Math.round((a.returnCancelRate / 100) * a.totalOrders);
  return (
      <>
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
      </>
  );
}
