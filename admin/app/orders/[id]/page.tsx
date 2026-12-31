'use client';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Banknote, Check, Image as ImageIcon, MapPin, MessageCircle, Package, PackageCheck, Phone, Truck, User, X } from 'lucide-react';
import AppShell, { BackLink, PageHead, PaymentPill, StatusPill, humanize } from '../../../components/AppShell';
import { api, apiError, apiJson, dt, rs } from '../../../lib/api';
import { fileUrl } from '../../../lib/format';
import { useToast } from '../../../components/Toast';
import { ConfirmDialog } from '../../../components/Dialog';

interface Detail {
  order: { id: string; order_number: string; status: string; payment_method: string; payment_status: string; subtotal: number; discount_total: number; delivery_charge: number; total: number; delivery_name: string; delivery_address: string; delivery_area: string; delivery_city: string; delivery_phone: string; placed_at: string | null; created_at: string; courier: string | null; tracking_ref: string | null; eta_text: string | null };
  items: { name_snapshot: string; quantity: number; unit_price: number; discount: number; line_total: number }[];
  windowExpiresAt: string | null;
  website?: boolean;
  site?: string | null;
  pendingBuyerNotice: 'payment_update' | 'order_sent' | null;
  noticePricePaisa: number;
  history: { from_status: string | null; to_status: string; changed_by: string; note: string | null; created_at: string }[];
}

// P4 stage chain. Index of the current status; cancelled/returned sit outside it.
const STAGES = ['confirmed', 'preparing', 'dispatched', 'delivered'] as const;
const stageIndex = (status: string) => ['awaiting_payment', 'paid'].includes(status) ? 0 : STAGES.indexOf(status as typeof STAGES[number]);

/** "Free to confirm until 3:40 pm tomorrow" — the buyer's 24-hour window decides the price of a message. */
function WindowNote({ until, pricePaisa }: { until: string | null; pricePaisa: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  if (!until) return null;
  const left = new Date(until).getTime() - now;
  if (left <= 0) return <div className="hint mt-1">Buyer&rsquo;s window closed: confirming now sends nothing for free; a paid notice (about {rs(pricePaisa)}) appears below once you decide.</div>;
  const h = Math.floor(left / 3_600_000); const m = Math.floor((left % 3_600_000) / 60_000);
  return <div className="hint" style={{ marginTop: 8, color: 'var(--success)' }}>Free to confirm until {dt(until)} ({h}h {m}m left): the buyer wrote recently, so the confirmation goes out as a normal message.</div>;
}

export default function OrderDetail() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [shot, setShot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ship, setShip] = useState({ courier: '', trackingRef: '', etaText: '' });
  const [ask, setAsk] = useState<'cancel' | 'reject' | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(() => { apiJson<Detail>(`/api/v1/admin/orders/${id}`).then(setD).catch(() => {}); }, [id]);
  useEffect(load, [load]);
  // Escape closes the screenshot viewer.
  useEffect(() => {
    if (!shot) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setShot(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shot]);

  // What each action is known to set, applied before the request so the page never shows the old state while it waits.
  const OPTIMISTIC: Record<string, Partial<Detail['order']>> = {
    preparing: { status: 'preparing' }, dispatched: { status: 'dispatched' }, delivered: { status: 'delivered' }, cancel: { status: 'cancelled' },
    'payment/verify': { status: 'paid', payment_status: 'verified' }, 'payment/cod-collected': { payment_status: 'cod_collected' },
  };
  async function act(path: string, body?: object, msg?: string) {
    setBusy(true);
    const guess = OPTIMISTIC[path];
    const before = d;
    if (guess) setD((x) => x && { ...x, order: { ...x.order, ...guess } });
    const r = await api(`/api/v1/admin/orders/${id}/${path}`, { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) });
    setBusy(false);
    if (r.ok) toast(msg || 'Done', 'success');
    else { setD(before); toast(await apiError(r), 'error'); } // never leave "Paid" standing for something that was not saved
    load();
  }
  async function viewShot() {
    const r = await apiJson<{ url?: string }>(`/api/v1/admin/orders/${id}/screenshot`).catch(() => ({ url: undefined }));
    if (r.url) setShot(fileUrl(r.url)); else toast('No stored screenshot for this order', 'error');
  }

  if (!d) return <AppShell><div className="skeleton" style={{ height: 40, width: 260, marginBottom: 20 }} /><div className="split"><div className="skeleton" style={{ height: 260 }} /><div className="skeleton" style={{ height: 200 }} /></div></AppShell>;
  const o = d.order;
  const claimed = o.payment_status === 'claimed';
  const where = d.website ? 'in the chat on your website' : 'on WhatsApp';
  const cancellable = !['delivered', 'cancelled', 'returned'].includes(o.status);
  const idx = stageIndex(o.status);
  const canPrepare = ['confirmed', 'paid'].includes(o.status);
  const cancel = () => setAsk('cancel');
  const address = [o.delivery_address, o.delivery_area, o.delivery_city].filter(Boolean).join(', ');

  return (
    <AppShell>
      <BackLink href="/orders" label="Orders" />
      <PageHead title={`Order ${o.order_number ?? '(draft)'}`} sub={`Placed ${dt(o.placed_at ?? o.created_at, true)} (PKT)`}
        action={<><StatusPill status={o.status} /><PaymentPill status={o.payment_status} /></>} />

      {idx >= 0 && (
        <div className="card pad" style={{ marginBottom: 20 }}>
          <ol className="steps mb-2">
            {STAGES.map((st, i) => <li key={st} className={i < idx ? 'done' : i === idx ? 'now' : ''}><span className="n">{i < idx ? <Check size={14} aria-hidden /> : i + 1}</span>{humanize(st)}</li>)}
          </ol>
          {canPrepare && <button className="btn" disabled={busy} onClick={() => act('preparing', undefined, 'Marked as preparing')}><Package aria-hidden /> Start preparing</button>}
          {o.status === 'preparing' && (
            <div className="form-row">
              <div className="field"><label htmlFor="courier">Courier</label><input id="courier" placeholder="TCS, Leopards, rider…" maxLength={60} value={ship.courier} onChange={(e) => setShip({ ...ship, courier: e.target.value })} /></div>
              <div className="field"><label htmlFor="tracking">Tracking no.</label><input id="tracking" className="mono" maxLength={80} value={ship.trackingRef} onChange={(e) => setShip({ ...ship, trackingRef: e.target.value })} /></div>
              <div className="field"><label htmlFor="eta">Delivery estimate</label><input id="eta" placeholder="2–3 din" maxLength={80} value={ship.etaText} onChange={(e) => setShip({ ...ship, etaText: e.target.value })} /></div>
              <button className="btn" disabled={busy} onClick={() => act('dispatched', ship, 'Marked as dispatched')}><Truck aria-hidden /> Mark dispatched</button>
            </div>
          )}
          {o.status === 'dispatched' && <button className="btn" disabled={busy} onClick={() => act('delivered', undefined, 'Marked as delivered')}><PackageCheck aria-hidden /> Mark delivered</button>}
          {o.status === 'preparing' && <div className="hint mt-1">{d.website ? 'The buyer gets the courier and estimate in the chat on your website.' : 'The buyer gets a WhatsApp message with the courier and estimate if they wrote in the last 24 hours; otherwise a paid notice appears below.'}</div>}
          {(o.courier || o.tracking_ref || o.eta_text) && <div className="hint mt-1">{[o.courier, o.tracking_ref, o.eta_text].filter(Boolean).join(' · ')}</div>}
          {d.history.length > 0 && (
            <details className="mt-2">
              <summary className="hint pointer">History</summary>
              <ul className="hint" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                {d.history.map((h, i) => <li key={i}>{dt(h.created_at, true)}: {humanize(h.to_status)} ({h.changed_by}){h.note ? ` — ${h.note}` : ''}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}

      <div className="split">
        <div className="card">
          <div className="card-head"><h2>Items</h2></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Item</th><th className="num">Qty</th><th className="num hide-sm">Unit</th><th className="num hide-sm">Discount</th><th className="num">Line</th></tr></thead>
              <tbody>
                {d.items.map((it, i) => (
                  <tr key={i}>
                    <td className="strong">{it.name_snapshot}</td>
                    <td className="num">{it.quantity}</td>
                    <td className="num hide-sm">{rs(it.unit_price)}</td>
                    <td className="num hide-sm" style={{ color: it.discount ? 'var(--success)' : undefined }}>{it.discount ? `−${rs(it.discount)}` : '—'}</td>
                    <td className="num strong">{rs(it.line_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card-foot block">
            <div className="kv num">
              <div className="row"><span className="muted">Subtotal</span><span>{rs(o.subtotal)}</span></div>
              <div className="row"><span className="muted">Discount</span><span style={{ color: o.discount_total ? 'var(--success)' : undefined }}>{o.discount_total ? `−${rs(o.discount_total)}` : '—'}</span></div>
              <div className="row"><span className="muted">Delivery</span><span>{o.delivery_charge ? rs(o.delivery_charge) : 'Free'}</span></div>
              <div className="row total"><span>Total</span><span>{rs(o.total)}</span></div>
            </div>
          </div>
        </div>

        <div>
          <div className="card pad">
            <h2 className="mb-2">Delivery</h2>
            <div className="detail-line"><User aria-hidden /><span className="strong">{o.delivery_name || '—'}</span></div>
            <div className="detail-line"><MapPin aria-hidden /><span>{address || '—'}</span></div>
            <div className="detail-line"><Phone aria-hidden /><span className="mono">{o.delivery_phone || '—'}</span></div>
          </div>

          <div className="card pad">
            <div className="row between mb-2">
              <h2 className="m0">Payment</h2>
              <span className="pill neutral"><Banknote size={13} aria-hidden />{humanize(o.payment_method)}</span>
            </div>
            {o.payment_method === 'bank_transfer' && (
              <div style={{ display: 'grid', gap: 10 }}>
                <button className="btn ghost block" onClick={viewShot}><ImageIcon aria-hidden /> View screenshot</button>
                <div className="grid-2 gap-1">
                  <button className="btn" disabled={!claimed || busy} onClick={() => act('payment/verify', undefined, d.website ? 'Payment verified. The customer is told in the chat' : 'Payment verified')}><Check aria-hidden /> Verify</button>
                  <button className="btn danger-ghost" disabled={!claimed || busy} onClick={() => { setReason(''); setAsk('reject'); }}><X aria-hidden /> Reject</button>
                </div>
                {!claimed && o.status === 'awaiting_payment' && <div className="hint">No payment screenshot to review yet.</div>}
              </div>
            )}
            {o.payment_method === 'cod' && (
              <button className="btn block" disabled={o.payment_status === 'cod_collected' || busy} onClick={() => act('payment/cod-collected', undefined, 'Marked collected')}><Check aria-hidden /> Mark cash collected</button>
            )}
            {o.payment_method === 'unset' && <div className="hint">The buyer hasn&apos;t chosen a payment method yet.</div>}
            {o.payment_method === 'bank_transfer' && claimed && (d.website ? <div className="hint mt-1">From {d.site ?? 'your website'}. The customer is told in the chat there.</div> : <WindowNote until={d.windowExpiresAt} pricePaisa={d.noticePricePaisa} />)}
            {d.pendingBuyerNotice && (
              <>
                <div className="divider" />
                <div className="hint mb-1">The buyer&rsquo;s 24-hour window had closed, so their {d.pendingBuyerNotice === 'order_sent' ? 'dispatch notice' : 'payment update'} was not sent. Sending it now uses a pre-approved message and costs about {rs(d.noticePricePaisa)} (Meta&rsquo;s rate).</div>
                <button className="btn block" disabled={busy} onClick={() => act('notify-buyer', { kind: d.pendingBuyerNotice }, 'Notice sent to the buyer')}><MessageCircle aria-hidden /> Send for about {rs(d.noticePricePaisa)}</button>
              </>
            )}
            {cancellable && (
              <>
                <div className="divider" />
                <button className="btn danger-ghost block" disabled={busy} onClick={cancel}><X aria-hidden /> Cancel order</button>
                <div className="hint mt-1">Items go back into stock and the buyer is told {where}.</div>
              </>
            )}
          </div>
        </div>
      </div>

      {shot && (
        <div className="modal-scrim" onClick={() => setShot(null)} role="dialog" aria-modal="true" aria-label="Payment screenshot">
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <button className="btn ghost icon-btn close" onClick={() => setShot(null)} aria-label="Close" autoFocus><X /></button>
            {/\.pdf(\?|$)/i.test(shot) ? (
              // A bank app's receipt sent as a PDF: a picture tag cannot show it.
              <a className="btn" href={shot} target="_blank" rel="noopener noreferrer"><ImageIcon aria-hidden /> Open the PDF receipt</a>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shot} alt="Payment screenshot sent by the buyer" style={{ display: 'block', maxWidth: '90vw', maxHeight: '86vh' }} />
            )}
          </div>
        </div>
      )}
      <ConfirmDialog open={ask === 'cancel'} onClose={() => setAsk(null)} onConfirm={() => { setAsk(null); act('cancel', undefined, 'Order cancelled'); }} title="Cancel this order?" confirmLabel="Cancel order" danger busy={busy}>
        <p className="m0">Its items go back into stock and the buyer is told {where}.</p>
      </ConfirmDialog>
      <ConfirmDialog open={ask === 'reject'} onClose={() => setAsk(null)} onConfirm={() => { setAsk(null); act('payment/reject', { reason: reason.trim() }, d.website ? 'Payment rejected. The customer is told in the chat' : 'Payment rejected'); }} title="Reject this payment?" confirmLabel="Reject payment" danger busy={busy}>
        <p>The buyer is asked for a valid screenshot. {d.website ? 'If none comes within the hours you set for unpaid orders in Settings (24 at first), the order is cancelled and its items go back into stock.' : 'The order stays open.'}</p>
        <div className="field mb-0">
          <label htmlFor="reject-reason">Reason for the buyer (optional)</label>
          <input id="reject-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="amount kam hai" maxLength={200} />
          <div className="hint mt-1">The buyer reads this {where} exactly as you type it. Leave it empty to only ask for a valid screenshot.</div>
        </div>
      </ConfirmDialog>
    </AppShell>
  );
}
