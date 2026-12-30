'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Bell, Landmark, MessageCircle, Plus, Save, Scale, Shield, Smile, Trash2, type LucideIcon } from 'lucide-react';
import AppShell, { EmptyState, PageHead } from '../../components/AppShell';
import DeliveryZones, { type Zone } from '../../components/DeliveryZones';
import { api, apiError, apiJson } from '../../lib/api';
import { numBox } from '../../lib/format';
import { useToast } from '../../components/Toast';
import { ConfirmDialog } from '../../components/Dialog';
import { WebsiteBotRow, type WebsiteChat } from '../../components/WebsiteBot';

interface Kb {
  delivery?: string; returns?: string; payment?: string; address?: string; hours?: string;
  faqs?: { q: string; a: string }[];
}
interface Settings {
  business_name: string;
  negotiation_defaults: { maxDiscountPct?: number; roundsMax?: number; stalemateAction?: 'handoff' | 'hold_and_close'; bulkTiers?: Tier[] };
  settings: { botEnabled?: boolean; defaultDeliveryCharge?: number; upsellEnabled?: boolean; kb?: Kb; afterFreeQuota?: 'continue' | 'handoff'; llmDailyCap?: number; unpaidExpiryHours?: number; codEnabled?: boolean; websiteChat?: WebsiteChat };
  bot_persona: { name?: string; style?: string; greeting?: string } | null;
  bankAccounts: { id: string; bank_name: string; account_title: string; account_number: string; is_default: boolean }[];
  deliveryZones: Zone[];
  readiness?: { ready: boolean; failing: string[]; steps: Record<string, { ok: boolean; reason?: string }> };
  websiteBot?: { open: boolean; shopId: string };
}

// Bargaining personalities → concession-curve presets (fraction of the discount gap
// conceded per round). Sakht crawls over 4 rounds; Narm gives most of it round one.
const STYLES: Record<string, { label: string; hint: string; Icon: LucideIcon; concessionSteps: number[]; roundsMax: number }> = {
  narm: { label: 'Narm', hint: 'Concedes quickly — friendly and generous. Good for fast sales.', Icon: Smile, concessionSteps: [0.6, 0.9, 1.0], roundsMax: 3 },
  standard: { label: 'Standard', hint: 'Balanced haggling — concedes steadily over 3 rounds.', Icon: Scale, concessionSteps: [0.5, 0.8, 1.0], roundsMax: 3 },
  sakht: { label: 'Sakht', hint: 'Tough negotiator — small concessions over 4 rounds. Protects margin.', Icon: Shield, concessionSteps: [0.25, 0.5, 0.75, 1.0], roundsMax: 4 },
};

interface Tier { minQty: number; extraDiscountPct: number }

export default function SettingsPage() {
  const toast = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const [bank, setBank] = useState({ bank_name: '', account_title: '', account_number: '' });
  const [delBankId, setDelBankId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [expiryHours, setExpiryHours] = useState('24');
  const [persona, setPersona] = useState({ name: '', greeting: '' });
  const load = () => apiJson<Settings>('/api/v1/admin/settings')
    .then((d) => { setS(d); setName(d.business_name ?? ''); setExpiryHours(String(d.settings.unpaidExpiryHours ?? 24)); setPersona({ name: d.bot_persona?.name ?? '', greeting: d.bot_persona?.greeting ?? '' }); })
    .catch(() => {});
  useEffect(() => { load(); }, []);

  /** PATCH settings; on failure show the server's reason and reload so optimistic edits revert. */
  async function patch(body: object, ok: string, kind: 'success' | 'info' = 'success'): Promise<boolean> {
    const r = await api('/api/v1/admin/settings', { method: 'PATCH', body: JSON.stringify(body) });
    if (r.ok) toast(ok, kind); else { toast(await apiError(r), 'error'); load(); }
    return r.ok;
  }

  async function saveName() {
    const v = name.trim();
    if (!v) { toast('Shop name cannot be empty', 'error'); return; }
    if (await patch({ businessName: v }, 'Shop name saved')) load();
  }

  async function savePersona() {
    if (await patch({ botPersona: { name: persona.name.trim(), greeting: persona.greeting.trim() } }, 'Bot name and greeting saved')) load();
  }
  async function saveExpiry() {
    if (await patch({ settings: { unpaidExpiryHours: Number(expiryHours) } }, 'Saved')) load();
  }
  async function saveNeg() {
    if (!s) return;
    await patch({ negotiationDefaults: s.negotiation_defaults }, 'Saved'); // the delivery charge is saved by the Delivery card alone (review P2-7)
  }
  async function toggleBot(on: boolean) {
    if (!s) return;
    setS({ ...s, settings: { ...s.settings, botEnabled: on } });
    // The server refuses `on` (409 not_ready) until every readiness check passes; the switch snaps back.
    if (!(await patch({ settings: { botEnabled: on } }, on ? 'Bot is now active' : 'Bot paused', on ? 'success' : 'info'))) load();
  }
  async function setStyle(style: string) {
    if (!s) return;
    const preset = STYLES[style];
    setS({ ...s, bot_persona: { ...(s.bot_persona ?? {}), style }, negotiation_defaults: { ...s.negotiation_defaults, roundsMax: preset.roundsMax } });
    await patch({ botPersona: { style }, negotiationDefaults: { concessionSteps: preset.concessionSteps, roundsMax: preset.roundsMax } }, `Bargaining style: ${preset.label}`);
  }
  async function saveMessages(afterFreeQuota: 'continue' | 'handoff', llmDailyCap: number) {
    if (!s) return;
    setS({ ...s, settings: { ...s.settings, afterFreeQuota, llmDailyCap } });
    await patch({ settings: { afterFreeQuota, llmDailyCap } }, 'Saved');
  }

  async function toggleUpsell(on: boolean) {
    if (!s) return;
    setS({ ...s, settings: { ...s.settings, upsellEnabled: on } });
    await patch({ settings: { upsellEnabled: on } }, on ? 'Upsell suggestions on' : 'Upsell suggestions off');
  }
  const kb = s?.settings.kb ?? {};
  const setKb = (patch: Partial<Kb>) => s && setS({ ...s, settings: { ...s.settings, kb: { ...kb, ...patch } } });
  async function saveKb() {
    if (!s) return;
    const faqs = (kb.faqs ?? []).filter((f) => f.q.trim() && f.a.trim());
    await patch({ settings: { kb: { ...kb, faqs } } }, 'Knowledgebase saved — bot ab in se jawab dega');
  }
  async function addBank() {
    if (!bank.bank_name || !bank.account_number) return;
    const r = await api('/api/v1/admin/bank-accounts', { method: 'POST', body: JSON.stringify({ ...bank, is_default: (s?.bankAccounts.length ?? 0) === 0 }) });
    if (!r.ok) return toast(await apiError(r), 'error');
    setBank({ bank_name: '', account_title: '', account_number: '' }); toast('Bank account added', 'success'); load();
  }
  async function delBank(id: string) {
    setDelBankId(null);
    setS((x) => x && { ...x, bankAccounts: x.bankAccounts.filter((b) => b.id !== id) }); // optimistic
    const r = await api(`/api/v1/admin/bank-accounts/${id}`, { method: 'DELETE' });
    if (!r.ok) toast(await apiError(r), 'error');
    load();
  }

  if (!s) return <AppShell><PageHead title="Settings" sub="Configure your bot, negotiation, and payments" /><div className="stack">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 110 }} />)}</div></AppShell>;
  const nd = s.negotiation_defaults;
  const setNd = (patch: Partial<typeof nd>) => setS({ ...s, negotiation_defaults: { ...nd, ...patch } });
  const tiers = nd.bulkTiers ?? [];
  const setTier = (i: number, patch: Partial<Tier>) => setNd({ bulkTiers: tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
  const faqs = kb.faqs ?? [];
  const botOn = s.settings.botEnabled !== false;
  // FR-P2.2 / FR-P2.6: the toggle is disabled, with the reason, while a readiness check fails.
  const notReady = !botOn && !!s.readiness && !s.readiness.ready;
  const currentStyle = s.bot_persona?.style ?? 'standard';

  return (
    <AppShell>
      <PageHead title="Settings" sub="Configure your bot, negotiation, and payments" />

      <Link href="/settings/whatsapp" className="card pad" style={{ display: 'flex', alignItems: 'center', gap: 12, textDecoration: 'none', color: 'inherit', marginBottom: 16 }}>
        <MessageCircle aria-hidden style={{ color: 'var(--brand)', flexShrink: 0 }} />
        <div className="fill">
          <h2 className="m0">WhatsApp</h2>
          <div className="desc">Connect the number the bot answers from, or check its status.</div>
        </div>
        <ArrowRight aria-hidden className="hint" />
      </Link>

      <Link href="/settings/notifications" className="card pad" style={{ display: 'flex', alignItems: 'center', gap: 12, textDecoration: 'none', color: 'inherit', marginBottom: 16 }}>
        <Bell aria-hidden style={{ color: 'var(--brand)', flexShrink: 0 }} />
        <div className="fill">
          <h2 className="m0">Notifications</h2>
          <div className="desc">Phone and email alerts for new orders, payment screenshots and handed-over chats.</div>
        </div>
        <ArrowRight aria-hidden className="hint" />
      </Link>

      <div className="eyebrow">Bot</div>
      <div className="card">
        <div className="card-head" style={{ borderBottom: '1px solid var(--border)' }}>
          <div className="setting-row w-full">
            <div>
              <div className="t">WhatsApp bot <span className={`pill ${botOn ? 'success' : 'neutral'} ml-1`}><span className="dot" aria-hidden />{botOn ? 'Active' : 'Paused'}</span></div>
              <div className="d">
                {botOn ? 'Replying to customers on WhatsApp' : notReady
                  ? <>Paused — finish setup first: {s.readiness?.steps[s.readiness.failing[0]!]?.reason}. <Link href={`/onboarding?step=${s.readiness?.failing[0]}`} className="link">Continue setup</Link></>
                  : 'Paused — customers get no automated replies'}
              </div>
            </div>
            <label className="switch"><input type="checkbox" aria-label="Bot active" checked={botOn} disabled={notReady} onChange={(e) => toggleBot(e.target.checked)} /><span className="track" /></label>
          </div>
        </div>
        {s.websiteBot && (
          <div className="card-head" style={{ borderBottom: '1px solid var(--border)' }}>
            <WebsiteBotRow open={s.websiteBot.open} shopId={s.websiteBot.shopId} saved={s.settings.websiteChat} botOn={botOn} codOn={s.settings.codEnabled !== false}
              onSaved={(websiteChat) => setS((x) => x && { ...x, settings: { ...x.settings, websiteChat } })} />
          </div>
        )}
        <div className="card-head" style={{ borderBottom: '1px solid var(--border)', display: 'block' }}>
          <div className="form-row">
            <div className="field grow-sm"><label htmlFor="bot-name">Bot name</label><input id="bot-name" maxLength={40} placeholder="e.g. Sana" value={persona.name} onChange={(e) => setPersona({ ...persona, name: e.target.value })} /></div>
            <div className="field" style={{ flex: '3 1 260px' }}><label htmlFor="bot-greet">Greeting</label><input id="bot-greet" maxLength={200} placeholder="Assalam-o-Alaikum! Ali Garments mein khush aamdeed." value={persona.greeting} onChange={(e) => setPersona({ ...persona, greeting: e.target.value })} /></div>
            <button className="btn" onClick={savePersona} disabled={persona.name === (s.bot_persona?.name ?? '') && persona.greeting === (s.bot_persona?.greeting ?? '')}><Save aria-hidden /> Save</button>
          </div>
          <div className="help">The first line a new customer gets; your business hours are added after it.</div>
        </div>
        <div className="card-head" style={{ borderBottom: 0 }}>
          <div className="setting-row w-full">
            <div><div className="t">Upsell suggestions</div><div className="d">After an order confirms, the bot suggests one cheap add-on that ships together.</div></div>
            <label className="switch"><input type="checkbox" aria-label="Upsell suggestions" checked={s.settings.upsellEnabled !== false} onChange={(e) => toggleUpsell(e.target.checked)} /><span className="track" /></label>
          </div>
        </div>
      </div>

      <div className="card pad" id="messages">
        <h2>Messages and AI</h2>
        <p className="hint mt-1">WhatsApp gives each number 1,000 free messages a month; after that Meta charges about Rs 4 each (its rate; check the current card). Choose what the bot does once the free ones are used.</p>
        <div className="field mt-2">
          <label htmlFor="after-quota">After the free 1,000 messages</label>
          <select id="after-quota" value={s.settings.afterFreeQuota ?? 'continue'} onChange={(e) => saveMessages(e.target.value as 'continue' | 'handoff', s.settings.llmDailyCap ?? 2000)}>
            <option value="continue">Keep selling (paid messages)</option>
            <option value="handoff">Hand new chats to me (buyers already checking out still finish)</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="llm-cap">AI calls per day</label>
          <input id="llm-cap" type="number" min={100} max={100000} step={100} value={numBox(s.settings.llmDailyCap ?? 2000)} onChange={(e) => setS({ ...s, settings: { ...s.settings, llmDailyCap: Number(e.target.value) } })} onBlur={(e) => saveMessages(s.settings.afterFreeQuota ?? 'continue', Math.min(100000, Math.max(100, Number(e.target.value) || 2000)))} />
          <div className="help">Past this, the bot hands chats to you instead of answering, so one busy day cannot use up the AI for every shop. 2,000 is plenty for a small shop.</div>
        </div>
      </div>

      <div className="card pad">
        <h2>Shop name</h2>
        <p className="section-desc mb-2">Ye naam customers ko WhatsApp par dikhta hai — bot isi naam se baat karta hai. Platform ka naam nahi, aap ki apni dukaan ka naam.</p>
        <div className="form-row">
          <div className="field" style={{ flex: '1 1 260px' }}>
            <label htmlFor="bizname">Business name</label>
            <input id="bizname" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ali Garments" onKeyDown={(e) => e.key === 'Enter' && saveName()} />
          </div>
          <button className="btn" onClick={saveName} disabled={!name.trim() || name.trim() === (s.business_name ?? '')}><Save aria-hidden /> Save</button>
        </div>
      </div>

      <div className="eyebrow">Negotiation</div>
      <div className="card pad">
        <h2 id="style-h">Bargaining style</h2>
        <p className="section-desc mb-2">How quickly the bot gives ground when a customer haggles. It never goes below your floor.</p>
        <div className="choices" role="radiogroup" aria-labelledby="style-h">
          {Object.entries(STYLES).map(([key, st]) => (
            <button key={key} className="choice" role="radio" aria-checked={currentStyle === key} onClick={() => setStyle(key)}>
              <span className="ico"><st.Icon aria-hidden /></span>
              <span><span className="t block">{st.label}</span><span className="d block">{st.hint}</span></span>
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-head"><div><h2>Negotiation rules</h2><div className="desc">Limits the bot works within. Per-product settings in the catalog override these.</div></div></div>
        <div style={{ padding: '18px 22px' }}>
          <div className="form-row">
            <div className="field"><label htmlFor="maxd">Max discount %</label><input id="maxd" type="number" min="0" max="100" placeholder="0" value={numBox(nd.maxDiscountPct)} onChange={(e) => setNd({ maxDiscountPct: Number(e.target.value) })} className="mini num" /></div>
            <div className="field"><label htmlFor="rounds">Haggle rounds</label><input id="rounds" type="number" min="1" max="10" value={numBox(nd.roundsMax ?? 3)} onChange={(e) => setNd({ roundsMax: Number(e.target.value) })} className="mini num" /></div>
            <div className="field"><label htmlFor="stall">When haggling stalls</label>
              <select id="stall" value={nd.stalemateAction ?? 'handoff'} onChange={(e) => setNd({ stalemateAction: e.target.value as 'handoff' | 'hold_and_close' })} className="w-auto">
                <option value="handoff">Hand the chat to me</option>
                <option value="hold_and_close">Bot holds at its last price</option>
              </select>
            </div>
          </div>
          <div className="divider" />
          <h3>Bulk discounts</h3>
          <p className="hint" style={{ margin: '2px 0 12px' }}>Extra % off, on top of the max discount, when a buyer takes at least this many pieces. Min price still applies.</p>
          <div className="grid-1">
            {tiers.map((t, i) => (
              <div className="row" key={i}>
                <input aria-label={`Tier ${i + 1} minimum pieces`} type="number" min="2" className="xs num" value={numBox(t.minQty)} onChange={(e) => setTier(i, { minQty: Number(e.target.value) })} />
                <span className="hint">pieces or more →</span>
                <input aria-label={`Tier ${i + 1} extra percent off`} type="number" min="0" max="100" className="xs num" placeholder="0" value={numBox(t.extraDiscountPct)} onChange={(e) => setTier(i, { extraDiscountPct: Number(e.target.value) })} />
                <span className="hint">% extra</span>
                <button className="btn subtle icon-btn" onClick={() => setNd({ bulkTiers: tiers.filter((_, j) => j !== i) })} aria-label={`Remove tier ${i + 1}`}><Trash2 /></button>
              </div>
            ))}
            <button className="btn ghost sm js-start" onClick={() => setNd({ bulkTiers: [...tiers, { minQty: 10, extraDiscountPct: 5 }] })}><Plus aria-hidden /> Add bulk tier</button>
          </div>
        </div>
        <div className="card-foot"><button className="btn" onClick={saveNeg}><Save aria-hidden /> Save negotiation rules</button></div>
      </div>

      <div className="eyebrow">Knowledgebase</div>
      <div className="card">
        <div className="card-head"><div><h2>Dukaan ki maloomat <span className="pill brand ml-1">Bot knowledgebase</span></h2><div className="desc">Customer &ldquo;delivery kitne din?&rdquo; ya &ldquo;return policy?&rdquo; pooche to bot YAHIN se jawab dega. Jo yahan nahi likha, bot kabhi khud se nahi banayega — keh dega &ldquo;malik se pooch kar batata hoon&rdquo;.</div></div></div>
        <div style={{ padding: '18px 22px' }}>
          <div className="grid-2">
            <div className="field m0"><label htmlFor="kb-delivery">Delivery (waqt, charges, areas)</label><textarea id="kb-delivery" rows={2} value={kb.delivery ?? ''} onChange={(e) => setKb({ delivery: e.target.value })} placeholder="Lahore mein 1-2 din, baqi shehr 3-4 din. Rs 200 delivery." /></div>
            <div className="field m0"><label htmlFor="kb-returns">Return / exchange policy</label><textarea id="kb-returns" rows={2} value={kb.returns ?? ''} onChange={(e) => setKb({ returns: e.target.value })} placeholder="7 din mein exchange, receipt ke sath. Sale items pe return nahi." /></div>
            <div className="field m0"><label htmlFor="kb-payment">Payment info</label><textarea id="kb-payment" rows={2} value={kb.payment ?? ''} onChange={(e) => setKb({ payment: e.target.value })} placeholder="COD ya bank transfer. Advance zaroori nahi." /></div>
            <div className="field m0"><label htmlFor="kb-address">Shop address</label><textarea id="kb-address" rows={2} value={kb.address ?? ''} onChange={(e) => setKb({ address: e.target.value })} placeholder="Shop 12, Liberty Market, Lahore" /></div>
            <div className="field m0"><label htmlFor="kb-hours">Timings</label><textarea id="kb-hours" rows={2} value={kb.hours ?? ''} onChange={(e) => setKb({ hours: e.target.value })} placeholder="Roz 11am - 10pm, Jumma 3pm se" /></div>
          </div>
          <div className="divider" />
          <h3>Custom FAQs</h3>
          <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
            {faqs.map((f, i) => (
              <div className="row no-wrap-row" key={i} >
                <input aria-label={`FAQ ${i + 1} question`} placeholder="Sawal — e.g. bulk discount milta hai?" value={f.q} onChange={(e) => setKb({ faqs: faqs.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)) })} />
                <input aria-label={`FAQ ${i + 1} answer`} placeholder="Jawab" value={f.a} onChange={(e) => setKb({ faqs: faqs.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)) })} />
                <button className="btn subtle icon-btn" onClick={() => setKb({ faqs: faqs.filter((_, j) => j !== i) })} aria-label={`Remove FAQ ${i + 1}`}><Trash2 /></button>
              </div>
            ))}
            <button className="btn ghost sm js-start" onClick={() => setKb({ faqs: [...faqs, { q: '', a: '' }] })}><Plus aria-hidden /> Add FAQ</button>
          </div>
        </div>
        <div className="card-foot"><button className="btn" onClick={saveKb}><Save aria-hidden /> Save knowledgebase</button></div>
      </div>

      <div className="eyebrow">Delivery</div>
      <div className="card pad">
        <h2>Delivery areas and charges</h2>
        <p className="section-desc mb-2">The bot quotes these when a buyer gives an address. An area marked not serviceable is refused politely.</p>
        <DeliveryZones s={s} onChange={load} />
      </div>

      <div className="eyebrow">Payments</div>
      <div className="card pad">
        <h2>Unpaid bank orders</h2>
        <p className="section-desc mb-2">A bank-transfer order with no payment screenshot is cancelled automatically after this many hours, and its items go back into stock. A screenshot that is waiting for your review is never cancelled.</p>
        <div className="form-row">
          <div className="field"><label htmlFor="expiry-h">Hours (6–72)</label><input id="expiry-h" type="number" min="6" max="72" step="1" className="num" style={{ width: 110 }} value={expiryHours} onChange={(e) => setExpiryHours(e.target.value)} /></div>
          <button className="btn" onClick={saveExpiry} disabled={!(Number(expiryHours) >= 6 && Number(expiryHours) <= 72) || Number(expiryHours) === (s.settings.unpaidExpiryHours ?? 24)}><Save aria-hidden /> Save</button>
        </div>
      </div>
      <div className="card">
        <div className="card-head"><div><h2>Bank accounts</h2><div className="desc">Shown to buyers who choose bank transfer. You verify every payment yourself.</div></div></div>
        {s.bankAccounts.length === 0 ? (
          <EmptyState icon={Landmark} title="No bank accounts" hint="Add one below to accept bank-transfer orders." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Bank</th><th>Account title</th><th>Account number</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {s.bankAccounts.map((b) => (
                  <tr key={b.id}>
                    <td className="strong">{b.bank_name} {b.is_default && <span className="pill brand ml-1">Default</span>}</td>
                    <td>{b.account_title}</td>
                    <td className="mono">{b.account_number}</td>
                    <td className="num"><button className="btn subtle icon-btn sm" onClick={() => setDelBankId(b.id)} aria-label={`Remove ${b.bank_name} account`}><Trash2 /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="card-foot">
          <div className="field m0 grow-sm"><label htmlFor="b-name">Bank name</label><input id="b-name" placeholder="e.g. Meezan Bank" value={bank.bank_name} onChange={(e) => setBank({ ...bank, bank_name: e.target.value })} /></div>
          <div className="field m0 grow-sm"><label htmlFor="b-title">Account title</label><input id="b-title" value={bank.account_title} onChange={(e) => setBank({ ...bank, account_title: e.target.value })} /></div>
          <div className="field" style={{ margin: 0, flex: '1 1 180px' }}><label htmlFor="b-num">Account number / IBAN</label><input id="b-num" className="mono" value={bank.account_number} onChange={(e) => setBank({ ...bank, account_number: e.target.value })} /></div>
          <button className="btn ghost" onClick={addBank} disabled={!bank.bank_name || !bank.account_number}><Plus aria-hidden /> Add account</button>
        </div>
      </div>
      <ConfirmDialog open={!!delBankId} onClose={() => setDelBankId(null)} onConfirm={() => delBankId && delBank(delBankId)} title="Remove this bank account?" confirmLabel="Remove account" danger>
        <p className="m0">The bot stops offering it for new orders. A shop with no other payment method keeps it.</p>
      </ConfirmDialog>
    </AppShell>
  );
}
