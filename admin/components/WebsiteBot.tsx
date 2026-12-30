'use client';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Copy, ExternalLink, Globe, Lock, OctagonPause, Save, Send } from 'lucide-react';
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

const B = ({ children }: { children: ReactNode }) => <strong className="ink-2">{children}</strong>;

/** Where the line goes on each kind of website. Button names are from each platform's own help pages, read 2026-12-30; they do change. */
const PLACES: { id: string; name: string; open?: { label: string; href: (site: string) => string }; steps: ReactNode[]; note: ReactNode }[] = [
  {
    id: 'shopify', name: 'Shopify', open: { label: 'Open my Shopify themes', href: () => 'https://admin.shopify.com/themes' },
    steps: [
      <>In Shopify, open <B>Online Store</B>.</>,
      <>Click the three dots beside your theme. Choose <B>Duplicate</B> first, so you have a copy to go back to.</>,
      <>Click the three dots of your live theme again and choose <B>Edit code</B>.</>,
      <>In the <B>layout</B> folder, open <B>theme.liquid</B> and go to the end of the file.</>,
      <>Paste your line just above <span className="mono">&lt;/body&gt;</span> and click <B>Save</B>.</>,
    ],
    note: 'If you change to a new theme later, paste the line there again.',
  },
  {
    id: 'wordpress', name: 'WordPress', open: { label: 'Open my WordPress', href: (site) => `https://${site}/wp-admin/` },
    steps: [
      <>In WordPress, open <B>Plugins</B> and add a new one. Search for <B>WPCode</B>, then install and activate it. It is free.</>,
      <>In the left menu, open <B>Code Snippets</B>, then <B>Header &amp; Footer</B>.</>,
      <>Paste your line in the <B>Footer</B> box and click <B>Save Changes</B>.</>,
    ],
    note: 'No Code Snippets in the menu? Look under Settings, then Header & Footer. A free WordPress.com website cannot add plugins; it needs a paid plan.',
  },
  {
    id: 'wix', name: 'Wix', open: { label: 'Open my Wix', href: () => 'https://manage.wix.com/' },
    steps: [
      <>In your Wix dashboard, open <B>Settings</B>, then <B>Custom Code</B> (under Development &amp; integrations).</>,
      <>Click <B>+ Add Custom Code</B> and paste your line.</>,
      <>Choose <B>All pages</B>, and place the code in <B>Body – end</B>.</>,
      <>Click <B>Apply</B>.</>,
    ],
    note: 'Your Wix website must be published and have its own domain. If you change the domain later, add the line again.',
  },
  {
    id: 'other', name: 'Something else',
    steps: [
      <>Send the line to the person who made your website, with the button above.</>,
      <>They paste it on every page, just above <span className="mono">&lt;/body&gt;</span>. It takes a few minutes.</>,
    ],
    note: 'Not sure what your website is made with? The person who made it will know.',
  },
];

/** Pick the kind of website, get the line and the steps for it. The choice is not saved: it is only needed once. */
function PasteGuide({ line, site }: { line: string; site: string }) {
  const toast = useToast();
  const [picked, setPicked] = useState<string | null>(null);
  const place = PLACES.find((p) => p.id === picked);
  const message = `Please add this line to every page of ${site}, just above </body>:\n\n${line}\n\nIt adds our chat bot to the website.`;
  return (
    <div className="mt-2">
      <div className="strong" id="web-made-with">2. What is your website made with?</div>
      <div className="row mt-1" role="group" aria-labelledby="web-made-with">
        {PLACES.map((p) => <button key={p.id} type="button" className="chip" aria-pressed={picked === p.id} onClick={() => setPicked(p.id)}>{p.name}</button>)}
      </div>
      {place && (
        <div className="paste-guide mt-2">
          <div className="field m0">
            <label htmlFor="web-line">Your line</label>
            <div className="row no-wrap-row">
              <input id="web-line" readOnly className="mono" value={line} onFocus={(e) => e.target.select()} />
              <button type="button" className="btn ghost" onClick={() => navigator.clipboard.writeText(line).then(() => toast('Copied', 'success'), () => toast('Could not copy. Select the line and copy it yourself.', 'error'))}><Copy aria-hidden /> Copy</button>
            </div>
          </div>
          {place.open
            ? <a className="btn ghost sm mt-1" href={place.open.href(site)} target="_blank" rel="noreferrer"><ExternalLink aria-hidden /> {place.open.label}</a>
            : <a className="btn ghost sm mt-1" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer"><Send aria-hidden /> Send it on WhatsApp</a>}
          <ol>{place.steps.map((step, i) => <li key={i}>{step}</li>)}</ol>
          <div className="help">{place.note}</div>
        </div>
      )}
      <div className="strong mt-2">3. See it on your website</div>
      <div className="help">Open <a className="link" href={`https://${site}`} target="_blank" rel="noreferrer">{site}</a> and refresh the page. The chat icon is in the bottom corner. You paste the line only once: this switch turns the bot on and off.</div>
    </div>
  );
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
  const [justOn, setJustOn] = useState(false); // the address box takes the cursor only when the merchant has just switched it on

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
        <Switch label="Website bot" checked={on} onChange={(v) => { setJustOn(v); void save({ enabled: v, sites: saved?.sites ?? [] }, v ? 'Website bot is on' : 'Website bot is off'); }} />
      </div>
      {on && (
        <div className="mt-2">
          {!codOn && <div className="form-error" role="alert"><span>Website orders are cash on delivery only, and yours is turned off. Until you turn it on, the bot hands those orders to you.</span></div>}
          <form className="form-row" onSubmit={(e) => { e.preventDefault(); void save({ enabled: true, sites: site.trim() ? [site.trim()] : [] }, 'Website address saved'); }}>
            <div className="field grow-sm"><label htmlFor="web-site"><span className="strong">1. Your website address</span></label><input id="web-site" inputMode="url" maxLength={200} placeholder="shop.pk" autoFocus={justOn && !savedSite} value={site} onChange={(e) => setSite(e.target.value)} /></div>
            <button className={`btn${savedSite ? ' ghost' : ''}`} disabled={busy || site.trim() === savedSite}><Save aria-hidden /> {savedSite ? 'Save' : 'Next'}</button>
          </form>
          <div className="help">The address your customers open. The bot answers only there, with or without www.</div>
          {savedSite && <PasteGuide line={line} site={savedSite} />}
          <div className="help">Want to try the bot first? <TestLink shopId={shopId} />. An order you place there is a real one in your shop.</div>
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
