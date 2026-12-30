'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Copy, ExternalLink, Globe, Lock, Save } from 'lucide-react';
import { api, apiError, apiJson } from '../lib/api';
import { useSiteUrl } from './AuthLayout';
import { ConfirmDialog } from './Dialog';
import { useToast } from './Toast';

/**
 * The bot on the merchant's own website (backend/src/web-chat). Two switches: the founders open it for
 * a shop (WebsiteBotShop, and WebsiteBotAll for every shop at once), and only then does the merchant's
 * own switch (WebsiteBotRow) work. Until then the merchant sees it blurred, with whom to contact.
 */

const PRODUCT_NAME = process.env.NEXT_PUBLIC_PRODUCT_NAME || 'Sahulatcart';

function Switch({ label, checked, onChange, locked = false }: { label: string; checked: boolean; onChange?: (on: boolean) => void; locked?: boolean }) {
  return (
    <label className={`switch${locked ? ' locked' : ''}`}>
      <input type="checkbox" aria-label={label} checked={checked} disabled={locked} onChange={(e) => onChange?.(e.target.checked)} />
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

/** The founders' switch for one shop, on its page in the console. */
export function WebsiteBotShop({ shopId, bot, own, onSaved }: { shopId: string; bot: ShopWebsiteBot; own: WebsiteChat | undefined; onSaved: (open: boolean) => void }) {
  const toast = useToast();
  async function set(open: boolean) {
    onSaved(open);
    const r = await api(`/api/v1/platform/merchants/${shopId}/website-bot`, { method: 'PUT', body: JSON.stringify({ open }) });
    if (!r.ok) { onSaved(!open); return toast(await apiError(r), 'error'); }
    toast(open ? 'Opened: the owner now sees the on/off button' : 'Closed: the website bot no longer answers for this shop', 'success');
  }
  return (
    <div className="card pad mt-2">
      <div className="setting-row">
        <div>
          <div className="t"><Globe size={16} aria-hidden /> Website bot</div>
          <div className="d">{bot.open
            ? `Open. The owner sees the on/off button, and has it ${own?.enabled ? 'on' : 'off'}${own?.sites?.length ? ` for ${own.sites.join(', ')}` : ''}. ${bot.chatsThisMonth.toLocaleString('en-PK')} of ${bot.limit.toLocaleString('en-PK')} chats this month.`
            : `Closed. The owner sees a blurred button and “Contact ${PRODUCT_NAME} for website bot activation”.`}</div>
          {!bot.on && <div className="d strong">It is off for every shop right now: <Link href="/platform/access" className="link">Access</Link>.</div>}
          {bot.on && bot.open && own?.enabled && <div className="d"><TestLink shopId={shopId} /></div>}
        </div>
        <Switch label="Website bot open for this shop" checked={bot.open} onChange={set} />
      </div>
    </div>
  );
}

/** One switch for every shop, on the console's Access page. */
export function WebsiteBotAll() {
  const toast = useToast();
  const [b, setB] = useState<{ on: boolean; shops: { id: string; name: string }[] } | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => apiJson<{ on: boolean; shops: { id: string; name: string }[] }>('/api/v1/platform/website-bot').then(setB).catch((e) => toast((e as Error).message, 'error')), [toast]);
  useEffect(() => { load(); }, [load]);
  async function set(on: boolean) {
    setBusy(true);
    const r = await api('/api/v1/platform/website-bot', { method: 'PUT', body: JSON.stringify({ on }) });
    setBusy(false);
    setAsking(false);
    if (!r.ok) return toast(await apiError(r), 'error');
    setB((x) => x && { ...x, on });
    toast(on ? 'The website bot is on for the shops listed' : 'The website bot is off for every shop', 'success');
  }
  return (
    <div className="card pad mt-3">
      {!b ? <div className="skeleton" style={{ height: 60 }} /> : (
        <div className="setting-row">
          <div>
            <h2 className="m0"><Globe size={18} aria-hidden /> Website bot</h2>
            <div className="d">{b.on ? 'Works for the shops you opened it for.' : 'Off for every shop, whatever their own switch says.'} Open or close a shop on its own page.</div>
            <div className="d mt-1">{b.shops.length === 0 ? 'Not open for any shop yet.' : <>Open for: {b.shops.map((s, i) => <span key={s.id}>{i > 0 && ', '}<Link href={`/platform/shops/${s.id}`} className="link">{s.name}</Link></span>)}</>}</div>
          </div>
          <Switch label="Website bot, all shops" checked={b.on} onChange={(on) => (on ? void set(true) : setAsking(true))} />
        </div>
      )}
      <ConfirmDialog open={asking} onClose={() => setAsking(false)} onConfirm={() => void set(false)} busy={busy} danger title="Turn the website bot off for every shop?" confirmLabel={busy ? 'Turning off…' : 'Turn it off'}>
        <p className="m0">It stops answering for every shop on the list, and their owners see the locked button. WhatsApp is not affected, and the list is kept.</p>
      </ConfirmDialog>
    </div>
  );
}
