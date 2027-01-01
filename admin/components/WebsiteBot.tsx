'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { Copy, ExternalLink, Globe, Lock, OctagonPause, Plus, Send, Trash2 } from 'lucide-react';
import { api, apiError, apiJson, rs } from '../lib/api';
import { ago } from '../lib/format';
import { humanize, Pill } from './AppShell';
import { ASKED, lockedTitle, WebsiteBotInfo, type WebsiteView } from './WebsiteBotLocked';
import { useSiteUrl } from './AuthLayout';
import { ConfirmDialog } from './Dialog';
import { useToast } from './Toast';

/**
 * The bot on the merchant's own website (backend/src/web-chat). Two switches: the founders open it for
 * a shop (WebsiteBotShops in Access, WebsiteBotShop on the shop's page), and only then does the
 * merchant's own switch (WebsiteBotRow) work. Until then the merchant sees it blurred (WebsiteBotLocked): "Ask for Pro", or
 * on Pro already, whom to contact. The plan alone never opens it; the founders' switch decides.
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

/** The test page on our own site; without a shop's ID it is empty. With `site` it has that website's name and products. */
function TestLink({ shopId, site }: { shopId: string; site?: string }) {
  return <a className="link" href={`${useSiteUrl()}/chat-test.html?shop=${shopId}${site ? `&site=${site}` : ''}`} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden /> {site ? <>Try it<span className="sr-only"> as {site}</span></> : 'Open the test page'}</a>;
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

/** Pick what this website is made with, get the line and the steps for it. The choice is not saved: it is only needed once. */
function PasteGuide({ line, site }: { line: string; site: string }) {
  const toast = useToast();
  const [picked, setPicked] = useState<string | null>(null);
  const place = PLACES.find((p) => p.id === picked);
  const message = `Please add this line to every page of ${site}, just above </body>:\n\n${line}\n\nIt adds our chat bot to the website.`;
  return (
    <div className="mt-2">
      <div className="strong" id="web-made-with">2. What is {site} made with?</div>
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
      <div className="help">Open <a className="link" href={`https://${site}`} target="_blank" rel="noreferrer">{site}</a> and look for the chat icon in the bottom corner. Then come back here: it says “Working” above. You paste the line only once; the switch turns the bot on and off. Is there already a WhatsApp button in that corner? Write <span className="mono">{'data-side="left"'}</span> in the line, before <span className="mono">async</span>, and the chat goes to the left.</div>
    </div>
  );
}

interface Site { host: string; seenAt: string | null }
interface Messages { used: number; limit: number; extra: number }
const count = (x: number) => x.toLocaleString('en-PK');
interface Mine { messages: Messages; advanceAbove: number | null; shopId: string; name: string; view: WebsiteView; plan: string; unpaid: boolean; enabled: boolean; sites: (Site & { name: string | null; sells: number })[]; products: number; canEdit: boolean; asked: boolean; maxSites: number }

/** "Working" once a page there has loaded the chat box. A week of silence may mean the line is gone, so the date is shown instead. */
function Seen({ at }: { at: string | null }) {
  const fresh = !!at && Date.now() - Date.parse(at) < 7 * 86_400_000;
  return <Pill kind={fresh ? 'success' : 'neutral'}>{fresh ? `Working, seen ${ago(at)}` : at ? `Last seen ${ago(at)}` : 'Not seen yet'}</Pill>;
}

/** What visitors of one website see as the shop's name. Save appears only when there is something to save. */
function SiteName({ host, saved, shopName, onSave }: { host: string; saved: string; shopName: string; onSave: (name: string) => Promise<void> }) {
  const [name, setName] = useState(saved);
  const [busy, setBusy] = useState(false);
  return (
    <form className="row no-wrap-row gap-1" onSubmit={async (e) => { e.preventDefault(); setBusy(true); await onSave(name.trim()); setBusy(false); }}>
      <label className="hint nowrap m0" htmlFor={`name-${host}`}>Name in the chat</label>
      <input id={`name-${host}`} maxLength={80} placeholder={shopName} value={name} onChange={(e) => setName(e.target.value)} />
      {name.trim() !== saved && <button className="btn ghost sm" disabled={busy}>Save</button>}
    </form>
  );
}

/** How website orders are paid, and the one rule that is only for them: bigger orders in advance. An empty box means no rule. */
function WebsitePayment({ saved, hasBank, codOn, onSaved }: { saved: number | null; hasBank: boolean; codOn: boolean; onSaved: (paisa: number | null) => void }) {
  const toast = useToast();
  const text = saved === null ? '' : String(saved / 100);
  const [above, setAbove] = useState(text);
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    const paisa = above.trim() === '' ? null : Math.round(Number(above) * 100);
    setBusy(true);
    const r = await api('/api/v1/admin/settings', { method: 'PATCH', body: JSON.stringify({ settings: { websiteAdvanceAbove: paisa } }) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) return toast(r ? await apiError(r) : 'No connection. Try again.', 'error');
    onSaved(paisa);
    toast(paisa === null ? 'Customers choose how to pay' : `Website orders above ${rs(paisa)} are paid in advance`, 'success');
  }
  return (
    <div className="mt-2">
      <div className="strong">Payment on your website</div>
      {!codOn && !hasBank && <div className="form-error" role="alert"><span>There is no way to pay: turn on cash on delivery in <Link className="link" href="/onboarding?step=payment">Setup</Link>, or add a bank account below. Until then the bot hands website orders to you.</span></div>}
      {!hasBank && saved !== null && <div className="form-error" role="alert"><span>Orders above {rs(saved)} have to be paid in advance, and there is no bank account to pay into, so the bot hands them to you. Add one below, or empty the box here.</span></div>}
      {!hasBank && saved === null ? <div className="help">Cash on delivery only. Add a bank account below, and customers can also pay in advance.</div> : (
        <>
          {hasBank && <div className="help">{codOn ? 'Customers choose cash on delivery or bank transfer.' : 'Bank transfer only.'} For a bank transfer the bot gives your account and asks for a screenshot. Check your account before you verify it: a screenshot can be faked.</div>}
          {codOn && (
            <form className="row gap-1 mt-1" onSubmit={save}>
              <label className="m0" htmlFor="web-advance">Advance payment for orders above Rs</label>
              <input id="web-advance" className="mini num" type="number" min="0" step="1" placeholder="Never" value={above} onChange={(e) => setAbove(e.target.value)} />
              {above.trim() !== text && <button className="btn ghost sm" disabled={busy}>Save</button>}
            </form>
          )}
        </>
      )}
    </div>
  );
}

/** The merchant's row in Settings → Bot. Nothing at all, not even while loading, for a shop that is not to know of it. */
export function WebsiteBotRow({ botOn, codOn, hasBank }: { botOn: boolean; codOn: boolean; hasBank: boolean }) {
  const toast = useToast();
  const siteUrl = useSiteUrl();
  const [b, setB] = useState<Mine | null>(null);
  const [site, setSite] = useState('');
  const [justOn, setJustOn] = useState(false); // the address box takes the cursor only when the merchant has just switched it on
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const saving = useRef(false);

  // Read again when the merchant comes back from their own website: it may have been seen for the first time.
  useEffect(() => {
    const load = () => apiJson<Mine>('/api/v1/admin/website-bot').then((x) => { if (!saving.current) setB(x); });
    load().catch(() => undefined);
    const back = () => { if (document.visibilityState === 'visible') load().catch(() => undefined); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);

  /** The page changes at once; if the server says no, it changes back. */
  async function save(now: Mine, enabled: boolean, hosts: string[], ok: (after: Mine) => string): Promise<boolean> {
    setB({ ...now, enabled, sites: now.sites.filter((s) => hosts.includes(s.host)) });
    setBusy(true);
    saving.current = true;
    const r = await api('/api/v1/admin/website-bot', { method: 'PUT', body: JSON.stringify({ enabled, sites: hosts, had: now.sites.map((s) => s.host) }) }).catch(() => null);
    saving.current = false;
    setBusy(false);
    if (!r?.ok) { setB(now); toast(r ? await apiError(r) : 'No connection. Try again.', 'error'); return false; }
    const after = (await r.json()) as Mine;
    setB(after);
    toast(ok(after), 'success');
    return true;
  }

  async function rename(host: string, name: string) {
    const r = await api(`/api/v1/admin/website-bot/sites/${host}`, { method: 'PATCH', body: JSON.stringify({ name }) }).catch(() => null);
    if (!r?.ok) return toast(r ? await apiError(r) : 'No connection. Try again.', 'error');
    setB((await r.json()) as Mine);
    toast('Name saved', 'success');
  }

  if (!b || b.view === 'hidden') return null;
  if (b.view === 'locked') {
    return (
      <div className="card-head bot-row"><div className="setting-row wrap-sm w-full">
        <div><div className="t">Website bot <WebsiteBotInfo offer={b} /></div><div className="d">The same bot, answering visitors on your own website.</div></div>
        <div className="locked-note">
          <span><Lock size={14} aria-hidden /> {b.plan === 'pro'
            ? <><a className="link" href={`${siteUrl}/support.html`} target="_blank" rel="noreferrer">Contact {PRODUCT_NAME}</a> for website bot activation</>
            : b.asked ? ASKED : <>Pro is coming soon. <Link className="link" href="/billing?plan=pro">Ask for Pro</Link></>}</span>
          <Switch label={`Website bot, locked. ${lockedTitle(b.plan)}`} checked={false} locked />
        </div>
      </div></div>
    );
  }

  const on = b.enabled;
  const spent = b.messages.used >= b.messages.limit && !b.messages.extra;
  const live = on && botOn && !b.unpaid && !spent && b.sites.length > 0;
  const about = !on ? (b.canEdit ? 'Turn it on to answer visitors on your own website.' : 'It is off.')
    : !botOn ? 'It starts once the WhatsApp bot above is active: both are one bot.'
    : !b.sites.length ? 'It starts when a website is added below.'
    : spent ? 'The messages of this month are used up, so website chats go to you.'
    : 'Answers visitors on your website, with the same products, prices and stock.';
  const hosts = b.sites.map((s) => s.host);
  const line = `<script src="${siteUrl}/widget.js" data-shop="${b.shopId}" async></script>`;
  const todo = b.sites.find((s) => !s.seenAt)?.host;
  const add = async () => {
    const added = (after: Mine) => after.sites.find((s) => !hosts.includes(s.host));
    if (await save(b, true, [...hosts, site.trim()], (after) => { const s = added(after); return s && s.sells < after.products ? `Website added. It sells ${s.sells} of your ${after.products} products: choose the others below` : 'Website added'; })) setSite('');
  };
  const remove = (host: string) => { setRemoving(null); void save(b, true, hosts.filter((h) => h !== host), () => `The bot no longer answers on ${host}`); };
  // Staff see how it stands; only the owner or a manager can change it.
  if (!b.canEdit) {
    return (
      <div className="card-head bot-row"><div className="w-full">
        <div className="t">Website bot <span className={`pill ${live ? 'success' : 'neutral'} ml-1`}><span className="dot" aria-hidden />{live ? 'On' : on ? 'Waiting' : 'Off'}</span></div>
        <div className="d">{about} Only the owner or a manager can change it.</div>
        {on && b.sites.length > 0 && <ul className="site-list">{b.sites.map((s) => <li key={s.host}><div className="site-head"><a className="link" href={`https://${s.host}`} target="_blank" rel="noreferrer">{s.host}</a> <Seen at={s.seenAt} /></div></li>)}</ul>}
      </div></div>
    );
  }
  return (
    <div className="card-head bot-row"><div className="w-full">
      <div className="setting-row">
        <div>
          <div className="t">Website bot <span className={`pill ${live ? 'success' : 'neutral'} ml-1`}><span className="dot" aria-hidden />{live ? 'On' : on ? 'Waiting' : 'Off'}</span></div>
          <div className="d">{about}</div>
        </div>
        <Switch label="Website bot" checked={on} busy={busy} onChange={(v) => { setJustOn(v); void save(b, v, hosts, () => (v ? 'Website bot is on' : 'Website bot is off')); }} />
      </div>
      {on && (
        <div className="mt-2">
          {b.unpaid && <div className="form-error" role="alert"><span>Your invoice is not paid, so the chat is hidden on your website. It comes back when the invoice is paid: <Link className="link" href="/billing">Billing</Link>.</span></div>}
          <div className="help mb-2">{count(b.messages.used)} of {count(b.messages.limit)} messages used this month{b.messages.extra > 0 && <>, and {count(b.messages.extra)} extra left</>}. <Link className="link" href="/billing">Buy more</Link></div>
          <div className="strong" id="web-sites">1. Your website address</div>
          {b.sites.length > 0 && (
            <ul className="site-list" aria-labelledby="web-sites">
              {b.sites.map((s) => (
                <li key={s.host}>
                  <div className="site-head"><a className="link" href={`https://${s.host}`} target="_blank" rel="noreferrer">{s.host}</a> <Seen at={s.seenAt} /></div>
                  <button type="button" className="btn subtle icon-btn sm" disabled={busy} onClick={() => setRemoving(s.host)} aria-label={`Remove ${s.host}`}><Trash2 aria-hidden /></button>
                  <div className="site-more">
                    <SiteName host={s.host} saved={s.name ?? ''} shopName={b.name} onSave={(name) => rename(s.host, name)} />
                    <Link className={`link${s.sells ? '' : ' danger'}`} href={`/catalog?site=${s.host}`}>{s.sells ? `Sells ${s.sells} of ${b.products} products` : 'Sells nothing yet: choose products'}<span className="sr-only"> on {s.host}</span></Link>
                    <TestLink shopId={b.shopId} site={s.host} />
                  </div>
                </li>
              ))}
            </ul>
          )}
          {b.sites.length < b.maxSites && (
            <form className="row no-wrap-row mt-1" onSubmit={(e) => { e.preventDefault(); void add(); }}>
              <input id="web-site" aria-label={b.sites.length ? 'Another website address' : 'Your website address'} inputMode="url" maxLength={200} placeholder={b.sites.length ? 'another-shop.pk' : 'shop.pk'} autoFocus={justOn && !b.sites.length} value={site} onChange={(e) => setSite(e.target.value)} />
              <button className={`btn${b.sites.length ? ' ghost' : ''}`} disabled={busy || !site.trim()}>{b.sites.length ? <><Plus aria-hidden /> Add</> : 'Next'}</button>
            </form>
          )}
          <div className="help">Up to {b.maxSites} websites. The bot answers only on these, with or without www. Each can have its own name and products; delivery charges, your policies and the monthly messages are shared.</div>
          {todo
            ? <PasteGuide key={todo} line={line} site={todo} />
            : hosts[0] && <details className="mt-2"><summary className="link">Show my line and the steps again</summary><PasteGuide line={line} site={hosts[0]} /></details>}
          <WebsitePayment saved={b.advanceAbove} hasBank={hasBank} codOn={codOn} onSaved={(advanceAbove) => setB((x) => x && { ...x, advanceAbove })} />
          <div className="help mt-2">{b.sites.length ? <>“Try it” opens a test page.</> : <>Want to try the bot first? <TestLink shopId={b.shopId} />.</>} An order you place there is a real one in your shop.</div>
        </div>
      )}
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} onConfirm={() => remove(removing!)} danger title={`Take ${removing} off the list?`} confirmLabel="Remove website">
        <p className="m0">The chat disappears from {removing} at once. Its chats and orders stay in your inbox and orders. If you add it again later, set its name again.</p>
      </ConfirmDialog>
    </div></div>
  );
}

/**
 * Which products each website sells. A product not in `soldOn` is sold on all of them; WhatsApp always sells
 * everything. `hosts` stays empty while the website bot is closed or has no website, and then nothing is shown.
 */
export function useSoldOn() {
  const toast = useToast();
  const [hosts, setHosts] = useState<string[]>([]);
  const [soldOn, setSoldOn] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [canEdit, setCanEdit] = useState(true);
  const load = useCallback(async () => {
    const b = await apiJson<Mine>('/api/v1/admin/website-bot');
    if (b.view !== 'open' || !b.sites.length) return;
    setCanEdit(b.canEdit);
    setSoldOn((await apiJson<{ soldOn: Record<string, string[]> }>('/api/v1/admin/website-bot/products')).soldOn);
    setHosts(b.sites.map((s) => s.host));
  }, []);
  useEffect(() => { load().catch(() => undefined); }, [load]); // the catalog works without it

  const isOn = (id: string, host: string) => (soldOn[id] ?? hosts).includes(host);
  /** The page changes at once; if the server says no, it is read again. */
  async function set(host: string, ids: string[], on: boolean): Promise<boolean> {
    setSoldOn((cur) => {
      const next = { ...cur };
      for (const id of ids) {
        const sites = hosts.filter((h) => (h === host ? on : (cur[id] ?? hosts).includes(h)));
        if (sites.length === hosts.length) delete next[id]; else next[id] = sites;
      }
      return next;
    });
    setBusy(true);
    const r = await api(`/api/v1/admin/website-bot/sites/${host}/products`, { method: 'PUT', body: JSON.stringify({ ids, on }) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { toast(r ? await apiError(r) : 'No connection. Try again.', 'error'); load().catch(() => undefined); }
    return !!r?.ok;
  }
  /** For the product's row in the catalog; nothing when it is sold everywhere. */
  const where = (id: string) => { const on = hosts.filter((h) => isOn(id, h)); return on.length === hosts.length ? null : on.length ? `Only on ${on.join(', ')} and WhatsApp` : 'Only on WhatsApp'; };
  return { hosts, busy: busy || !canEdit, canEdit, isOn, set, where };
}
type SoldOn = ReturnType<typeof useSoldOn>;

/** The catalog as one website sees it: a switch per product, saved at once. */
export function SiteProducts({ host, products, sold }: { host: string; products: { id: string; name: string; price: number }[]; sold: SoldOn }) {
  const toast = useToast();
  const on = products.filter((p) => sold.isOn(p.id, host)).map((p) => p.id);
  const off = products.filter((p) => !on.includes(p.id)).map((p) => p.id);
  const all = async (ids: string[], to: boolean) => {
    if (await sold.set(host, ids, to)) toast(to ? `All products are sold on ${host}` : `Nothing is sold on ${host} now. Turn on the ones you want.`, 'success', { label: 'Undo', onClick: () => void sold.set(host, ids, !to) });
  };
  return (
    <div className="card">
      <div className="card-head">
        <div><h2>Sold on {host}: {on.length} of {products.length}</h2><div className="desc">The bot on this website knows only the products that are on. WhatsApp sells all of them.</div></div>
        <div className="row gap-1">
          <button type="button" className="btn ghost sm" disabled={sold.busy || !off.length} onClick={() => void all(off, true)}>All on</button>
          <button type="button" className="btn ghost sm" disabled={sold.busy || !on.length} onClick={() => void all(on, false)}>All off</button>
        </div>
      </div>
      <ul className="switch-list">
        {products.map((p) => (
          <li key={p.id} className="setting-row">
            <div><Link href={`/catalog/${p.id}`} className="link">{p.name}</Link><span className="d block">{rs(p.price)}</span></div>
            <Switch label={`Sell ${p.name} on ${host}`} checked={sold.isOn(p.id, host)} busy={!sold.canEdit} onChange={(v) => void sold.set(host, [p.id], v)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The same choice on one product's page. */
export function ProductSoldOn({ id }: { id: string }) {
  const sold = useSoldOn();
  if (!sold.hosts.length) return null;
  return (
    <>
      <div className="divider" />
      <div className="setting-row"><div><div className="t" style={{ fontSize: 14 }}>Sold on</div><div className="d">Always on WhatsApp. Saved at once.</div></div></div>
      {sold.hosts.map((h) => (
        <div key={h} className="setting-row mt-1"><span>{h}</span><Switch label={`Sell on ${h}`} checked={sold.isOn(id, h)} busy={sold.busy} onChange={(v) => void sold.set(h, [id], v)} /></div>
      ))}
    </>
  );
}

interface ShopAccess { open: boolean; plan: string; unpaid: boolean; sites: Site[] }
export interface ShopWebsiteBot extends ShopAccess { on: boolean; messages: Messages }

/** What the founders need beside the switch. It never blocks them: a shop on any plan can be opened. */
function AccessFacts({ s }: { s: ShopAccess }) {
  return (
    <>
      <span className="row gap-1">
        {s.open === (s.plan === 'pro') ? <Pill kind="neutral">{humanize(s.plan)}</Pill> : <Pill kind="warning">{s.open ? `Open, but on ${humanize(s.plan)}` : 'On Pro, not opened yet'}</Pill>}
        {s.unpaid && <Pill kind="danger">Unpaid: its bot is off</Pill>}
      </span>
      {s.sites.length > 0 && <span className="d block">{s.sites.map((x) => `${x.host} (${x.seenAt ? `seen ${ago(x.seenAt)}` : 'not seen yet'})`).join(', ')}</span>}
    </>
  );
}

/** Open or close one shop. The page changes at once, back if the server says no; `busy` is the shop being saved. */
function useOpenShop(on: boolean, onSaved: (shopId: string, open: boolean) => void): { busy: string | null; set: (shopId: string, name: string, open: boolean) => Promise<void> } {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const set = async (shopId: string, name: string, open: boolean) => {
    onSaved(shopId, open);
    setBusy(shopId);
    const r = await api(`/api/v1/platform/merchants/${shopId}/website-bot`, { method: 'PUT', body: JSON.stringify({ open }) }).catch(() => null);
    setBusy(null);
    if (!r?.ok) { onSaved(shopId, !open); return toast(r ? await apiError(r) : 'No connection. Try again.', 'error'); }
    toast(open ? `Opened: ${name} can use the website bot${on ? ' now' : ' once you start it again for all shops'}` : `Closed: ${name} cannot use the website bot any more`, 'success');
  };
  return { busy, set };
}

/** The founders' switch for one shop, on its page in the console. */
export function WebsiteBotShop({ shopId, name, bot, own, onSaved }: { shopId: string; name: string; bot: ShopWebsiteBot; own: { enabled?: boolean } | undefined; onSaved: (open: boolean) => void }) {
  const { busy, set } = useOpenShop(bot.on, (_id, open) => onSaved(open));
  return (
    <div className="card pad mt-2">
      <div className="setting-row">
        <div>
          <div className="t"><Globe size={16} aria-hidden /> Website bot</div>
          <div className="d">{bot.open && !bot.on ? 'Open, but the owner sees nothing of it while it is stopped for every shop.' : bot.open
            ? `Open. The owner sees the on/off button, and has it ${own?.enabled ? 'on' : 'off'}. ${count(bot.messages.used)} of ${count(bot.messages.limit)} messages this month, ${count(bot.messages.extra)} extra left.`
            : `Closed. The owner sees a blurred button and “${bot.plan === 'pro' ? `Contact ${PRODUCT_NAME} for website bot activation` : 'Pro is coming soon. Ask for Pro'}”, once Access shows it to all merchants.`}</div>
          <div className="mt-1"><AccessFacts s={bot} /></div>
          {!bot.on && <div className="d strong">It is stopped for every shop right now: <Link href="/platform/access" className="link">Access</Link>.</div>}
          {bot.on && bot.open && own?.enabled && <div className="d"><TestLink shopId={shopId} /></div>}
        </div>
        <Switch label="Website bot open for this shop" checked={bot.open} busy={!!busy} onChange={(open) => void set(shopId, name, open)} />
      </div>
    </div>
  );
}

interface Shops { on: boolean; announced: boolean; shops: (ShopAccess & { id: string; name: string })[] }

/** Access in the console: which shops have the website bot, and one stop for all of them. */
export function WebsiteBotShops() {
  const toast = useToast();
  const [b, setB] = useState<Shops | null>(null);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => apiJson<Shops>('/api/v1/platform/website-bot').then(setB).catch((e) => toast((e as Error).message, 'error')), [toast]);
  useEffect(() => { load(); }, [load]);
  const { busy, set } = useOpenShop(!!b?.on, (id, open) => setB((x) => x && { ...x, shops: x.shops.map((s) => (s.id === id ? { ...s, open } : s)) }));

  async function setAll(on: boolean) {
    setSaving(true);
    const r = await api('/api/v1/platform/website-bot', { method: 'PUT', body: JSON.stringify({ on }) }).catch(() => null);
    setSaving(false);
    setAsking(false);
    if (!r?.ok) return toast(r ? await apiError(r) : 'No connection. Try again.', 'error');
    setB((x) => x && { ...x, on });
    toast(on ? 'The website bot works again for the shops you opened' : 'The website bot is stopped for every shop', 'success');
  }

  async function announce(announced: boolean) {
    setSaving(true);
    setB((x) => x && { ...x, announced });
    const r = await api('/api/v1/platform/website-bot', { method: 'PUT', body: JSON.stringify({ announced }) }).catch(() => null);
    setSaving(false);
    if (!r?.ok) { setB((x) => x && { ...x, announced: !announced }); return toast(r ? await apiError(r) : 'No connection. Try again.', 'error'); }
    toast(announced ? 'Every merchant sees the website bot now, blurred, with “Ask for Pro”' : 'Only the shops you opened see the website bot', 'success');
  }

  return (
    <div className="card mt-3">
      <div className="card-head"><div>
        <h2><Globe size={18} aria-hidden /> Website bot</h2>
        <div className="desc">Turn on the shops that may use it. They get everything that belongs to it, for up to 3 websites. No other shop can use it, not even on Pro.</div>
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
          <div className="setting-row pad">
            <div><div className="t">Show it to all merchants</div><div className="d">{b.announced ? 'The other shops see it blurred, with “Pro is coming soon. Ask for Pro”.' : 'Off while you test: only the shops you opened below know that it exists.'}</div></div>
            <Switch label="Show the website bot to all merchants" checked={b.announced} busy={saving} onChange={(v) => void announce(v)} />
          </div>
          <ul className="switch-list">
            {b.shops.map((s) => (
              <li key={s.id} className="setting-row">
                <div className="stack-sm"><Link href={`/platform/shops/${s.id}`} className="link">{s.name}</Link><AccessFacts s={s} /></div>
                <Switch label={`Website bot for ${s.name}`} checked={s.open} busy={busy === s.id} onChange={(open) => void set(s.id, s.name, open)} />
              </li>
            ))}
          </ul>
          {b.on && b.shops.some((s) => s.open) && <div className="card-foot"><button type="button" className="btn sm danger-ghost" onClick={() => setAsking(true)}><OctagonPause aria-hidden /> Stop it for every shop…</button></div>}
        </>
      )}
      <ConfirmDialog open={asking} onClose={() => setAsking(false)} onConfirm={() => void setAll(false)} busy={saving} danger title="Stop the website bot for every shop?" confirmLabel={saving ? 'Stopping…' : 'Stop it'}>
        <p className="m0">It stops answering at once, and disappears from the portal of every shop{b?.announced ? ', where it is shown blurred' : ''}. WhatsApp is not affected. Your choice of shops is kept, so you can start it again here.</p>
      </ConfirmDialog>
    </div>
  );
}
