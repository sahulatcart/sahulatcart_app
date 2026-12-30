'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Copy, ExternalLink, Globe, Lock, OctagonPause, Save } from 'lucide-react';
import { api, apiError, apiJson } from '../lib/api';
import { useSiteUrl } from './AuthLayout';
import { ConfirmDialog } from './Dialog';
import { useToast } from './Toast';

/**
 * The bot on the merchant's own website (backend/src/web-chat). Two switches: the founders open it for
 * a shop (WebsiteBotShops in Access, WebsiteBotShop on the shop's page), and only then does the
 * merchant's own switch (WebsiteBotRow) work. Until then the merchant sees it blurred, with whom to contact.
 */

const PRODUCT_NAME = process.env.NEXT_PUBLIC_PRODUCT_NAME || 'Sahulatcart';

function Switch({ label, checked, onChange, locked = false, busy = false }: { label: string; checked: boolean; onChange?: (on: boolean) => void; locked?: boolean; busy?: boolean }) {
  return (
    <label className={`switch${locked ? ' locked' : ''}`}>
      <input type="checkbox" aria-label={label} checked={checked} disabled={locked || busy} onChange={(e) => onChange?.(e.target.checked)} />
      <span className="track" />
    </label>
  );
}

/** The test page on our own site; without a shop's ID it is empty. */
function TestLink({ shopId }: { shopId: string }) {
  return <a className="link" href={`${useSiteUrl()}/chat-test.html?shop=${shopId}`} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden /> Open the test page</a>;
}

export interface WebsiteChat { enabled?: boolean; sites?: string[] }

/** The merchant's row in Settings → Bot. */
export function WebsiteBotRow({ open, shopId, saved, botOn, codOn, onSaved }: {
  open: boolean; shopId: string; saved: WebsiteChat | undefined; botOn: boolean; codOn: boolean; onSaved: (c: WebsiteChat) => void;
}) {
  const toast = useToast();
  const siteUrl = useSiteUrl();
  const on = open && saved?.enabled === true;
  const savedSite = saved?.sites?.[0] ?? '';
  const [site, setSite] = useState(savedSite);
  const [busy, setBusy] = useState(false);

  /** The page changes at once; if the server says no, it changes back. */
  async function save(next: { enabled: boolean; sites: string[] }, ok: string) {
    const before = saved ?? {};
    onSaved(next);
    setBusy(true);
    const r = await api('/api/v1/admin/website-bot', { method: 'PUT', body: JSON.stringify(next) });
    setBusy(false);
    if (!r.ok) { onSaved(before); return toast(await apiError(r), 'error'); }
    const { websiteChat } = (await r.json()) as { websiteChat: { enabled: boolean; sites: string[] } };
    onSaved(websiteChat);
    setSite(websiteChat.sites[0] ?? '');
    toast(ok, 'success');
  }

  if (!open) {
    return (
      <div className="setting-row wrap-sm w-full">
        <div><div className="t">Website bot</div><div className="d">The same bot, answering visitors on your own website.</div></div>
        <div className="locked-note">
          <span><Lock size={14} aria-hidden /> <a className="link" href={`${siteUrl}/support.html`} target="_blank" rel="noreferrer">Contact {PRODUCT_NAME}</a> for website bot activation</span>
          <Switch label={`Website bot, locked. Contact ${PRODUCT_NAME} for activation`} checked={false} locked />
        </div>
      </div>
    );
  }

  const line = `<script src="${siteUrl}/widget.js" data-shop="${shopId}" async></script>`;
  return (
    <div className="w-full">
      <div className="setting-row">
        <div>
          <div className="t">Website bot <span className={`pill ${on && botOn ? 'success' : 'neutral'} ml-1`}><span className="dot" aria-hidden />{on ? (botOn ? 'On' : 'Waiting') : 'Off'}</span></div>
          <div className="d">{!on ? 'Turn it on to answer visitors on your own website.' : botOn ? 'Answers visitors on your website, with the same products, prices and stock.' : 'It starts once the WhatsApp bot above is active: both are one bot.'}</div>
        </div>
        <Switch label="Website bot" checked={on} onChange={(v) => save({ enabled: v, sites: saved?.sites ?? [] }, v ? 'Website bot is on' : 'Website bot is off')} />
      </div>
      {on && (
        <div className="mt-2">
          {!codOn && <div className="form-error" role="alert"><span>Website orders are cash on delivery only, and yours is turned off. Until you turn it on, the bot hands those orders to you.</span></div>}
          <form className="form-row" onSubmit={(e) => { e.preventDefault(); void save({ enabled: true, sites: site.trim() ? [site.trim()] : [] }, 'Website address saved'); }}>
            <div className="field grow-sm"><label htmlFor="web-site">1. Your website address</label><input id="web-site" inputMode="url" maxLength={200} placeholder="shop.pk" value={site} onChange={(e) => setSite(e.target.value)} /></div>
            <button className="btn ghost" disabled={busy || site.trim() === savedSite}><Save aria-hidden /> Save</button>
          </form>
          <div className="help mb-2">The bot answers only on this website, with or without www.</div>
          <div className="field m0">
            <label htmlFor="web-line">2. Paste this line in your website, just before <span className="mono">&lt;/body&gt;</span></label>
            <div className="row no-wrap-row">
              <input id="web-line" readOnly className="mono" value={line} onFocus={(e) => e.target.select()} />
              <button type="button" className="btn ghost" onClick={() => navigator.clipboard.writeText(line).then(() => toast('Copied', 'success'), () => toast('Could not copy. Select the line and copy it yourself.', 'error'))}><Copy aria-hidden /> Copy</button>
            </div>
          </div>
          <div className="help">Want to see it first? <TestLink shopId={shopId} />. An order you place there is a real one in your shop.</div>
        </div>
      )}
    </div>
  );
}

export interface ShopWebsiteBot { on: boolean; open: boolean; chatsThisMonth: number; limit: number }

/** Open or close one shop. The page changes at once, back if the server says no; `busy` is the shop being saved. */
function useOpenShop(onSaved: (shopId: string, open: boolean) => void): { busy: string | null; set: (shopId: string, name: string, open: boolean) => Promise<void> } {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const set = async (shopId: string, name: string, open: boolean) => {
    onSaved(shopId, open);
    setBusy(shopId);
    const r = await api(`/api/v1/platform/merchants/${shopId}/website-bot`, { method: 'PUT', body: JSON.stringify({ open }) }).catch(() => null);
    setBusy(null);
    if (!r?.ok) { onSaved(shopId, !open); return toast(r ? await apiError(r) : 'No connection. Try again.', 'error'); }
    toast(open ? `Opened: ${name} now has the on/off button in Settings` : `Closed: ${name} sees the blurred button again`, 'success');
  };
  return { busy, set };
}

/** The founders' switch for one shop, on its page in the console. */
export function WebsiteBotShop({ shopId, name, bot, own, onSaved }: { shopId: string; name: string; bot: ShopWebsiteBot; own: WebsiteChat | undefined; onSaved: (open: boolean) => void }) {
  const { busy, set } = useOpenShop((_id, open) => onSaved(open));
  return (
    <div className="card pad mt-2">
      <div className="setting-row">
        <div>
          <div className="t"><Globe size={16} aria-hidden /> Website bot</div>
          <div className="d">{bot.open
            ? `Open. The owner sees the on/off button, and has it ${own?.enabled ? 'on' : 'off'}${own?.sites?.length ? ` for ${own.sites.join(', ')}` : ''}. ${bot.chatsThisMonth.toLocaleString('en-PK')} of ${bot.limit.toLocaleString('en-PK')} chats this month.`
            : `Closed. The owner sees a blurred button and “Contact ${PRODUCT_NAME} for website bot activation”.`}</div>
          {!bot.on && <div className="d strong">It is stopped for every shop right now: <Link href="/platform/access" className="link">Access</Link>.</div>}
          {bot.on && bot.open && own?.enabled && <div className="d"><TestLink shopId={shopId} /></div>}
        </div>
        <Switch label="Website bot open for this shop" checked={bot.open} busy={!!busy} onChange={(open) => void set(shopId, name, open)} />
      </div>
    </div>
  );
}

interface Shops { on: boolean; shops: { id: string; name: string; open: boolean }[] }

/** Access in the console: which shops have the website bot, and one stop for all of them. */
export function WebsiteBotShops() {
  const toast = useToast();
  const [b, setB] = useState<Shops | null>(null);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => apiJson<Shops>('/api/v1/platform/website-bot').then(setB).catch((e) => toast((e as Error).message, 'error')), [toast]);
  useEffect(() => { load(); }, [load]);
  const { busy, set } = useOpenShop((id, open) => setB((x) => x && { ...x, shops: x.shops.map((s) => (s.id === id ? { ...s, open } : s)) }));

  async function setAll(on: boolean) {
    setSaving(true);
    const r = await api('/api/v1/platform/website-bot', { method: 'PUT', body: JSON.stringify({ on }) });
    setSaving(false);
    setAsking(false);
    if (!r.ok) return toast(await apiError(r), 'error');
    setB((x) => x && { ...x, on });
    toast(on ? 'The website bot works again for the shops you opened' : 'The website bot is stopped for every shop', 'success');
  }

  return (
    <div className="card mt-3">
      <div className="card-head"><div>
        <h2><Globe size={18} aria-hidden /> Website bot</h2>
        <div className="desc">Turn on the shops that may use it. They get a working on/off button in their Settings; every other shop sees it blurred.</div>
      </div></div>
      {!b ? <div className="skeleton" style={{ height: 80, margin: 16 }} /> : (
        <>
          {!b.on && (
            <div className="pad">
              <div className="status-strip warning" style={{ marginBottom: 0 }}>
                <span className="selling warning"><OctagonPause aria-hidden /><span><span className="t">Stopped for every shop</span><span className="r block">No website bot answers, whatever is turned on below.</span></span></span>
                <button type="button" className="btn sm" disabled={saving} onClick={() => void setAll(true)}>{saving ? 'Starting…' : 'Start it again'}</button>
              </div>
            </div>
          )}
          <ul className="switch-list">
            {b.shops.map((s) => (
              <li key={s.id} className="setting-row">
                <Link href={`/platform/shops/${s.id}`} className="link">{s.name}</Link>
                <Switch label={`Website bot for ${s.name}`} checked={s.open} busy={busy === s.id} onChange={(open) => void set(s.id, s.name, open)} />
              </li>
            ))}
          </ul>
          {b.on && b.shops.some((s) => s.open) && <div className="card-foot"><button type="button" className="btn sm danger-ghost" onClick={() => setAsking(true)}><OctagonPause aria-hidden /> Stop it for every shop…</button></div>}
        </>
      )}
      <ConfirmDialog open={asking} onClose={() => setAsking(false)} onConfirm={() => void setAll(false)} busy={saving} danger title="Stop the website bot for every shop?" confirmLabel={saving ? 'Stopping…' : 'Stop it'}>
        <p className="m0">It stops answering at once, and every owner sees the blurred button. WhatsApp is not affected. Your choice of shops is kept, so you can start it again here.</p>
      </ConfirmDialog>
    </div>
  );
}
