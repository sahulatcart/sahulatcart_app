'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Ban, Bot, Globe, Hand, MessagesSquare, Send, Undo2, UserRound } from 'lucide-react';
import AppShell, { EmptyState, PageHead, humanize } from '../../components/AppShell';
import { api, apiError, apiJson, dt } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { WebsiteBotLocked, type WebsiteView } from '../../components/WebsiteBotLocked';
import { ConfirmDialog } from '../../components/Dialog';
import { ago, phone } from '../../lib/format';

interface Customer { id: string; name: string | null; wa_id: string; wa_opt_in_status: 'unknown' | 'in' | 'out'; wa_opt_in_at: string | null; is_blocked: boolean }
interface Convo { id: string; status: string; current_state: string; last_message_at: string; unread_count: number; channel?: string; site?: string | null; customers: Pick<Customer, 'name' | 'wa_id' | 'wa_opt_in_status' | 'is_blocked'> | null }
interface Msg { direction: string; sender: string; body: string; status: string; created_at: string }
interface Detail { conversation: { id: string; status: string; window_expires_at: string | null; channel?: string; site?: string | null; customers: Customer | null }; messages: Msg[] }

/** Made-up chats, for the blurred website list of a shop that does not have the website bot. */
const EXAMPLE = [['Ahmed', 'Bot · Completed · 4 min ago'], ['Website visitor', 'Bot · Negotiating · 12 min ago'], ['Sana', 'Bot · Completed · 1 h ago'], ['Bilal', 'You · Handoff · 2 h ago'], ['Website visitor', 'Bot · Browsing · 3 h ago'], ['Hina', 'Bot · Completed · 5 h ago'], ['Usman', 'Bot · Completed · 8 h ago']] as const;
/** WhatsApp and website chats are two lists: a busy website would push the WhatsApp buyers off one. Tabs only where the website bot is shown. */
type Channel = 'whatsapp' | 'website';
const CHANNELS: { id: Channel; label: string }[] = [{ id: 'whatsapp', label: 'WhatsApp' }, { id: 'website', label: 'Website' }];
const initials = (s: string) => (s || '?').trim().slice(0, 1).toUpperCase();

export default function Inbox() {
  const toast = useToast();
  const [convos, setConvos] = useState<Convo[] | null>(null);
  const [channel, setChannel] = useState<Channel>('whatsapp');
  const [view, setView] = useState<WebsiteView>('hidden');
  const [tabs, setTabs] = useState(false);
  const [waiting, setWaiting] = useState<Record<Channel, number>>({ whatsapp: 0, website: 0 });
  const [sel, setSel] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  // One per chat: a reply that was started for one customer must not wait in the next one's box.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const text = (sel && drafts[sel]) || '';
  const setText = (v: string) => { if (sel) setDrafts((x) => ({ ...x, [sel]: v })); };
  const [busy, setBusy] = useState(false);
  const msgRef = useRef<HTMLDivElement>(null);

  const wanted = useRef<Channel>(channel);
  wanted.current = channel;
  const [limit, setLimit] = useState(50);
  const loadConvos = useCallback(() => {
    apiJson<{ conversations: Convo[]; unread?: Record<Channel, number> }>(`/api/v1/admin/conversations?channel=${channel}&limit=${limit}`).then((r) => {
      if (wanted.current !== channel) return; // the answer for the other tab, late
      setConvos(r.conversations);
      if (r.unread) setWaiting(r.unread);
    }).catch(() => {});
  }, [channel, limit]);
  useEffect(() => { apiJson<{ websiteBot?: WebsiteView }>('/api/v1/admin/me').then((r) => { const v = r.websiteBot ?? 'hidden'; setView(v); if (v !== 'hidden') setTabs(true); }).catch(() => {}); }, []);
  const pick = (c: Channel) => { if (c === channel) return; setChannel(c); setLimit(50); setConvos(null); setSel(null); setDetail(null); };
  const loadDetail = useCallback((id: string) => { apiJson<Detail>(`/api/v1/admin/conversations/${id}`).then(setDetail).catch(() => {}); }, []);
  useEffect(() => { loadConvos(); const t = setInterval(loadConvos, 5000); return () => clearInterval(t); }, [loadConvos]);
  // A link from the dashboard queue opens its chat. Read once on mount; useSearchParams would need a Suspense boundary.
  useEffect(() => { const c = new URLSearchParams(window.location.search).get('c'); if (c) { setDetail(null); setSel(c); } }, []);
  useEffect(() => { if (!sel) return; loadDetail(sel); const t = setInterval(() => { if (!document.hidden) loadDetail(sel); }, 4000); /* reading marks as read, so not while nobody looks */ return () => clearInterval(t); }, [sel, loadDetail]);
  // A chat opened by a link may be of the other list. A shop whose website bot was closed keeps its old website chats: they show their tab too.
  const of = detail?.conversation.channel;
  useEffect(() => { if (of === 'website') { setTabs(true); setChannel('website'); } }, [of]);
  useEffect(() => { if (waiting.website > 0) setTabs(true); }, [waiting.website]);
  // Scroll the messages container itself (NOT scrollIntoView, which would scroll the whole page).
  useEffect(() => { if (msgRef.current) msgRef.current.scrollTop = msgRef.current.scrollHeight; }, [detail?.messages.length, sel]);

  async function act(path: string, body?: object) {
    if (!sel) return;
    setBusy(true);
    const r = await api(`/api/v1/admin/conversations/${sel}/${path}`, { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) });
    setBusy(false); loadDetail(sel); loadConvos();
    if (!r.ok) toast(await apiError(r), 'error');
    return r.ok;
  }
  // P5: block / unblock the customer behind the open chat.
  const [confirmBlock, setConfirmBlock] = useState(false);
  async function setBlocked(blocked: boolean) {
    const c = shown?.conversation.customers;
    if (!c || !sel) return;
    setConfirmBlock(false);
    setBusy(true);
    const before = detail;
    setDetail((x) => x && x.conversation.customers ? { ...x, conversation: { ...x.conversation, customers: { ...x.conversation.customers, is_blocked: blocked } } } : x); // optimistic
    const r = await api(`/api/v1/admin/customers/${c.id}/${blocked ? 'block' : 'unblock'}`, { method: 'POST' });
    setBusy(false);
    if (!r.ok) setDetail(before);
    loadDetail(sel); loadConvos();
    if (!r.ok) toast(await apiError(r), 'error');
    else toast(blocked ? 'Customer blocked' : 'Customer unblocked', 'info', { label: 'Undo', onClick: () => setBlocked(!blocked) });
  }
  async function send() { if (!text.trim()) return; const t = text; setText(''); if (!(await act('send', { text: t }))) setText(t); }
  const open = (id: string) => { setDetail(null); setSel(id); };
  const shown = detail && detail.conversation.id === sel ? detail : null;
  const takenOver = shown?.conversation.status === 'human_takeover';
  const onWebsite = shown?.conversation.channel === 'website';
  // WhatsApp refuses free-form replies 24h after the buyer's last message. A website chat has no such limit.
  const expires = shown?.conversation.window_expires_at;
  const windowClosed = !onWebsite && !!expires && new Date(expires).getTime() <= Date.now();
  const canType = takenOver && !windowClosed;
  const [quotaUsed, setQuotaUsed] = useState(false);
  useEffect(() => { apiJson<{ outbound: number; freeQuota: number }>('/api/v1/admin/usage').then((u) => setQuotaUsed(u.outbound >= u.freeQuota)).catch(() => {}); }, []);
  const name = shown?.conversation.customers?.name || phone(shown?.conversation.customers?.wa_id);
  const cust = shown?.conversation.customers ?? null;
  const optState = !cust ? '' : onWebsite ? `On ${shown?.conversation.site ?? 'your website'}` : cust.is_blocked ? 'Blocked' : cust.wa_opt_in_status === 'out' ? `Opted out ${cust.wa_opt_in_at ? dt(cust.wa_opt_in_at) : ''}` : cust.wa_opt_in_status === 'in' ? `Opted in ${cust.wa_opt_in_at ? dt(cust.wa_opt_in_at) : ''}` : 'Opt-in unknown';

  return (
    <AppShell>
      <PageHead title="Inbox" sub="Every chat with your customers. Take over any of them — the bot pauses while you reply." />
      {tabs && (
        <div className="row gap-1 mb-2" role="group" aria-label="Which chats">
          {CHANNELS.map((c) => (
            <button key={c.id} type="button" className="chip" aria-pressed={channel === c.id} onClick={() => pick(c.id)}>
              {c.id === 'website' ? <Globe aria-hidden /> : <MessagesSquare aria-hidden />} {c.label}{waiting[c.id] > 0 && <span className="n" aria-label={`${waiting[c.id]} waiting`}>{waiting[c.id]}</span>}
            </button>
          ))}
        </div>
      )}
      {/* A shop that had the bot before keeps its old website chats: then the list itself is shown. */}
      {channel === 'website' && view === 'locked' && convos?.length === 0 && !sel ? (
        <WebsiteBotLocked>
          <div className="card inbox">
            <div className="convo-list">
              {EXAMPLE.map(([who, meta], i) => (
                <div key={i} className="convo"><div className="avatar">{initials(who)}</div><div className="fill"><span className="who">{who}</span><div className="meta">{meta}</div><div className="meta"><Globe aria-hidden /> your-shop.pk</div></div></div>
              ))}
            </div>
            <div className="chat" />
          </div>
        </WebsiteBotLocked>
      ) : <div className={`card inbox ${sel ? 'has-sel' : ''}`}>
        {/* Conversation list */}
        <div className="convo-list" role="list" aria-label="Conversations">
          {(convos ?? []).map((c) => {
            const nm = c.customers?.name || phone(c.customers?.wa_id);
            const human = c.status === 'human_takeover';
            return (
              <button key={c.id} role="listitem" className="convo" aria-current={sel === c.id} onClick={() => open(c.id)}>
                <div className="avatar" aria-hidden>{initials(nm)}</div>
                <div className="fill">
                  <div className="row between" style={{ flexWrap: 'nowrap', gap: 8 }}>
                    <span className="who">{nm}</span>
                    {c.customers?.is_blocked ? <span className="pill neutral">blocked</span> : c.customers?.wa_opt_in_status === 'out' ? <span className="pill warning">opted out</span> : null}
                    {c.unread_count > 0 && <span className="pill danger" aria-label={`${c.unread_count} unread`}>{c.unread_count}</span>}
                  </div>
                  <div className="meta">
                    {human ? <><Hand aria-hidden /> You</> : <><Bot aria-hidden /> Bot</>}
                    <span aria-hidden>·</span><span>{humanize(c.current_state)}</span>
                    <span aria-hidden>·</span><span>{ago(c.last_message_at)}</span>
                  </div>
                  {c.channel === 'website' && <div className="meta"><Globe aria-hidden /> <span>{c.site ?? 'Website'}</span></div>}
                </div>
              </button>
            );
          })}
          {convos && convos.length === 0 && <EmptyState icon={MessagesSquare} title="No chats yet" hint={channel === 'website' ? 'Chats appear here when visitors write on your website.' : 'Conversations appear here when customers message your WhatsApp number.'} />}
          {convos && convos.length >= limit && limit < 500 && <button type="button" className="btn subtle w-full" onClick={() => setLimit(limit + 50)}>Show older chats</button>}
          {!convos && [0, 1, 2, 3].map((i) => <div key={i} style={{ padding: '14px 16px' }}><div className="skeleton" style={{ height: 36 }} /></div>)}
        </div>

        {/* Chat pane */}
        <div className="chat">
          {!sel ? (
            <div style={{ margin: 'auto' }}><EmptyState icon={MessagesSquare} title="Pick a conversation" hint="Choose a chat on the left to read it or reply." /></div>
          ) : (
            <>
              <div className="chat-head">
                <div className="row" style={{ gap: 10, flexWrap: 'nowrap', minWidth: 0 }}>
                  <button className="btn subtle icon-btn chat-back" onClick={() => setSel(null)} aria-label="Back to conversations"><ArrowLeft /></button>
                  <div className="avatar" aria-hidden><UserRound size={18} /></div>
                  <div style={{ minWidth: 0 }}>
                    <div className="strong" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name || '…'}</div>
                    <div className="hint nowrap">{cust?.is_blocked ? 'Blocked, nobody replies' : cust?.wa_opt_in_status === 'out' ? 'Opted out, the bot stays silent' : takenOver ? 'You are replying' : 'Bot is replying'}{optState ? ` · ${optState}` : ''}</div>
                  </div>
                </div>
                {shown && (
                  <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                    {cust && (cust.is_blocked
                      ? <button className="btn ghost sm" onClick={() => setBlocked(false)} disabled={busy}><Ban aria-hidden /> Unblock</button>
                      : <button className="btn ghost sm" onClick={() => setConfirmBlock(true)} disabled={busy} aria-label="Block customer"><Ban aria-hidden /><span className="hide-sm"> Block</span></button>)}
                    {takenOver
                      ? <button className="btn ghost sm" onClick={() => act('release')} disabled={busy}><Undo2 aria-hidden /><span>Hand back<span className="hide-sm"> to bot</span></span></button>
                      : <button className="btn sm" onClick={() => act('takeover')} disabled={busy}><Hand aria-hidden /> Take over</button>}
                  </div>
                )}
              </div>

              <div ref={msgRef} className="chat-body" aria-live="polite">
                {(shown?.messages ?? []).map((m, i) => {
                  const inbound = m.direction === 'inbound';
                  const agent = m.sender === 'agent';
                  return (
                    <div key={i} className={`bubble-wrap ${inbound ? 'in' : 'out'} ${agent ? 'agent' : ''}`}>
                      <div className="bubble">{m.body}</div>
                      <div className="bubble-meta">{inbound ? 'Customer' : agent ? 'You' : m.sender === 'bot' ? 'Bot' : m.sender} · {dt(m.created_at)}{!inbound ? ` · ${m.status}` : ''}</div>
                    </div>
                  );
                })}
                {!shown && <div className="skeleton" style={{ height: 60, width: '60%' }} />}
              </div>

              {takenOver && !windowClosed && (
                <div className="notice brand">
                  <Hand aria-hidden /> The bot stays silent in this chat until you click “Hand back”.
                </div>
              )}
              {windowClosed && (
                <div className="notice" role="note">
                  <AlertTriangle aria-hidden /> The customer last wrote over 24 hours ago, so WhatsApp blocks replies until they message again. Call them instead.
                </div>
              )}
              <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
                <label htmlFor="reply" className="sr-only">Reply</label>
                <input id="reply" className="fill" placeholder={canType ? 'Type a reply…' : windowClosed ? 'Replies are blocked for now' : 'Take over to reply yourself'} value={text} onChange={(e) => setText(e.target.value)} disabled={!canType} />
                {quotaUsed && canType && !onWebsite && <span className="pill warning" title="The free 1,000 messages for this month are used; Meta charges for this one">paid</span>}
                <button className="btn icon-btn" disabled={!canType || !text.trim() || busy} aria-label={quotaUsed && !onWebsite ? 'Send (paid message)' : 'Send'}><Send /></button>
              </form>
            </>
          )}
        </div>
      </div>}
      <ConfirmDialog open={confirmBlock} onClose={() => setConfirmBlock(false)} onConfirm={() => setBlocked(true)} title={`Block ${name}?`} confirmLabel="Block customer" danger busy={busy}>
        <p className="m0">Their messages are kept but the bot never answers them. You can unblock any time.</p>
      </ConfirmDialog>
    </AppShell>
  );
}
