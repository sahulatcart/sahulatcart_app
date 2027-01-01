// Billing (SRS P7): the trial, the monthly invoice, soft enforcement. Nothing here moves money:
// the merchant pays Nubrix by bank transfer and the platform console marks the invoice paid.
import type { SupabaseClient } from '@supabase/supabase-js';
import { PLANS, type Plan, type SubscriptionStatus } from '@app/shared';
import { loadConfig } from '../config';
import { getServiceClient } from './supabase';
import { runJob } from './job-runs';
import { logger } from './logger';
import { notify } from './notify';
import { periodMonth } from './usage';

export type BotMode = 'sell' | 'handoff' | 'off';

export interface Subscription {
  id: string;
  merchant_id: string;
  plan: Plan;
  status: SubscriptionStatus;
  trial_ends_at: string | null;
  trial_warned_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  requested_plan: Plan | null;
  created_at?: string | null;
}

const DAY = 86_400_000;
const WARN_DAYS = 7;
const GRACE_DAYS = 7;

export const isPlan = (v: unknown): v is Plan => v === 'pilot' || v === 'basic' || v === 'pro';

/** The paid plan a lapsed pilot is invoiced for: pilot has no price, so its first invoice is Basic. */
export const paidPlan = (p: Plan): Plan => (p === 'pilot' ? 'basic' : p);

export function planPricePaisa(plan: Plan): number {
  const cfg = loadConfig();
  return plan === 'pro' ? cfg.PLAN_PRO_PRICE_PAISA : plan === 'basic' ? cfg.PLAN_BASIC_PRICE_PAISA : 0;
}

export function addMonths(iso: string, n: number): string {
  const d = new Date(iso);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString();
}

/** A shop with no subscription row (older than P7) is not unpaid. */
export const isUnpaid = (sub: Pick<Subscription, 'status'> | null): boolean => sub?.status === 'past_due' || sub?.status === 'expired';

/**
 * What the bot may do for this shop (FR-P7.6). Off beats everything; a shop with no subscription
 * row (older than P7) sells, never fail-closed; past_due/expired or a used-up conversation
 * allowance means hand-off only: messages are stored, the merchant replies by hand, nothing is lost.
 */
export function botMode(m: { status?: string | null; settings?: { botEnabled?: boolean } | null }, sub: Pick<Subscription, 'plan' | 'status'> | null, conversationsThisMonth: number): { mode: BotMode; reason: 'suspended' | 'bot_off' | 'past_due' | 'limit' | null } {
  if (m.status === 'suspended') return { mode: 'off', reason: 'suspended' };
  if (m.settings?.botEnabled === false) return { mode: 'off', reason: 'bot_off' };
  if (!sub) return { mode: 'sell', reason: null };
  if (isUnpaid(sub)) return { mode: 'handoff', reason: 'past_due' };
  if (conversationsThisMonth >= PLANS[sub.plan].conversations) return { mode: 'handoff', reason: 'limit' };
  return { mode: 'sell', reason: null };
}

/** The first instant of this period month in Pakistan time. */
export const monthStart = (month = periodMonth()): string => new Date(`${month}-01T00:00:00+05:00`).toISOString();

/** shortcut: counts chats touched this month (inbound or a merchant reply) via last_message_at; upgrade to a SQL count of distinct inbound conversation_ids when a shop nears its limit. */
export async function conversationsThisMonth(db: SupabaseClient, merchantId: string): Promise<number> {
  // Website chats have an allowance of their own, in messages (web-chat/messages.ts).
  const { count } = await db.from('conversations').select('id', { count: 'exact', head: true }).eq('merchant_id', merchantId).gte('last_message_at', monthStart()).neq('channel', 'website');
  return count ?? 0;
}

export async function getSubscription(db: SupabaseClient, merchantId: string): Promise<Subscription | null> {
  const { data } = await db.from('subscriptions').select('*').eq('merchant_id', merchantId).maybeSingle();
  return (data as Subscription | null) ?? null;
}

/** The orchestrator's one call per inbound message: may the bot still sell for this shop? */
export async function billingMode(db: SupabaseClient, merchant: { id: string; status?: string | null; settings?: { botEnabled?: boolean } | null }): Promise<ReturnType<typeof botMode>> {
  let sub = await getSubscription(db, merchant.id);
  if (!sub) return { mode: 'sell', reason: null };
  // A trial that has used its messages ends here, at the next buyer's message, and not up to six
  // hours later when the job runs: "whichever comes first" is what the pricing page promises.
  if (sub.status === 'trial' && (await settleTrial(db, sub)).ended) sub = { ...sub, status: 'past_due' };
  if (isUnpaid(sub)) return botMode(merchant, sub, 0);
  return botMode(merchant, sub, await conversationsThisMonth(db, merchant.id));
}

/** FR-P7.2: bootstrap gives every new shop the free trial (PLANS.pilot: its days, or its messages if they run out first). Idempotent per merchant. */
export async function ensureTrial(db: SupabaseClient, merchantId: string, now: Date = new Date()): Promise<void> {
  const existing = await db.from('subscriptions').select('id').eq('merchant_id', merchantId).maybeSingle();
  if (existing.data) return;
  await db.from('subscriptions').insert({ merchant_id: merchantId, plan: 'pilot', status: 'trial', trial_ends_at: new Date(now.getTime() + PLANS.pilot.trialDays * DAY).toISOString() });
}

const rs = (paisa: number): string => `Rs ${Math.round(paisa / 100).toLocaleString('en-PK')}`;
const day = (iso: string): string => new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeZone: 'Asia/Karachi' }).format(new Date(iso));

/** One due invoice for the period starting at `from`, unless one exists; the merchant is told how to pay. */
async function createInvoice(db: SupabaseClient, sub: Subscription, from: string): Promise<string | null> {
  const plan = paidPlan(sub.plan);
  const existing = await db.from('invoices').select('id').eq('subscription_id', sub.id).eq('period_start', from).maybeSingle();
  if (existing.data) return null;
  const period_end = addMonths(from, 1);
  const amount_paisa = planPricePaisa(plan);
  const { data, error } = await db.from('invoices').insert({ merchant_id: sub.merchant_id, subscription_id: sub.id, plan, period_start: from, period_end, amount_paisa, website_messages: null, status: 'due' }).select('id').single();
  if (error || !data) { logger.error({ err: error?.message, subscriptionId: sub.id }, 'invoice insert failed'); return null; }
  const bank = loadConfig().PLATFORM_BANK_DETAILS;
  await notify(db, sub.merchant_id, {
    type: 'system',
    title: `Invoice due: ${PLANS[plan].label} plan, ${rs(amount_paisa)}`,
    body: `For ${day(from)} to ${day(period_end)}. Transfer ${rs(amount_paisa)} to:\n${bank || '(bank details not set yet; contact support)'}\nThen open Billing and enter your transfer reference.`,
    data: { action: 'invoice_due', invoiceId: data.id },
  });
  return data.id as string;
}

/**
 * WhatsApp messages the shop has sent since its trial began. The meter keeps one row per number per
 * month, so this adds the months from the one the trial started in; a new shop sent nothing before
 * its trial, which makes that the trial's own count. A failed read counts as 0: a database blip
 * must never end somebody's trial.
 */
export async function trialMessagesSent(db: SupabaseClient, sub: Pick<Subscription, 'merchant_id' | 'created_at'>): Promise<number> {
  let q = db.from('message_usage').select('outbound_count').eq('merchant_id', sub.merchant_id);
  if (sub.created_at) q = q.gte('period_month', periodMonth(new Date(sub.created_at)));
  const { data, error } = await q;
  if (error) { logger.warn({ err: error.message, merchantId: sub.merchant_id }, 'trial message count failed'); return 0; }
  return (data ?? []).reduce((n, r) => n + ((r as { outbound_count?: number }).outbound_count ?? 0), 0);
}

/**
 * End a trial that is over: its days have passed, or the shop has sent PLANS.pilot.trialMessages
 * messages first. Either way the ending is the same one: the first invoice is due and the bot hands
 * new chats to the merchant until it is paid. The portal stays open; nothing is deleted.
 *
 * Called by the job and by billingMode() (a buyer's message), which can run at the same moment, so
 * each step is one conditional UPDATE. Messages running out only pulls the end date to now; the
 * invoice is keyed on that stored date (unique per subscription), and only the caller whose
 * UPDATE flips the status tells the merchant.
 */
export async function settleTrial(db: SupabaseClient, sub: Subscription, now: Date = new Date()): Promise<{ ended: boolean; invoiceId: string | null }> {
  const no = { ended: false, invoiceId: null };
  if (sub.status !== 'trial' || !sub.trial_ends_at) return no;
  const nowIso = now.toISOString();
  let endsAt = sub.trial_ends_at;
  let usedUp = false;
  if (new Date(endsAt).getTime() > now.getTime()) {
    const limit = PLANS.pilot.trialMessages;
    if (!limit || (await trialMessagesSent(db, sub)) < limit) return no;
    const moved = await db.from('subscriptions').update({ trial_ends_at: nowIso, updated_at: nowIso }).eq('id', sub.id).eq('status', 'trial').gt('trial_ends_at', nowIso).select('id').maybeSingle();
    if (!moved.data) return no; // another caller is ending it, or already has
    endsAt = nowIso;
    usedUp = true;
  }
  const inv = await createInvoice(db, sub, endsAt);
  const won = await db.from('subscriptions').update({ status: 'past_due', updated_at: nowIso }).eq('id', sub.id).eq('status', 'trial').select('id').maybeSingle();
  if (!won.data) return no;
  const n = PLANS.pilot.trialMessages.toLocaleString('en-PK');
  await notify(db, sub.merchant_id, {
    type: 'system',
    title: usedUp ? `Your free pilot has ended: ${n} messages used` : 'Your free pilot has ended',
    body: 'The bot now hands every new chat to you until the first invoice is paid. Your customers\' messages are still stored and you can reply by hand. Open Billing to pay.',
    data: { action: 'trial_ended', invoiceId: inv, why: usedUp ? 'messages' : 'days' },
  });
  return { ended: true, invoiceId: inv };
}

/**
 * The daily billing pass (FR-P7.3, P7.6, P7.7). Idempotent: every step is keyed on a column it sets.
 *  - trial ending in 7 days → one notice (and email through notify()).
 *  - trial over (its days, or its messages first: settleTrial) → past_due, first invoice due.
 *  - active, period ending in 7 days → next invoice due.
 *  - active, period over by 7 days with the invoice still due → past_due.
 */
export async function runBillingJob(db: SupabaseClient, now: Date = new Date()): Promise<{ warned: string[]; pastDue: string[]; invoiced: string[] }> {
  const out = { warned: [] as string[], pastDue: [] as string[], invoiced: [] as string[] };
  const nowIso = now.toISOString();
  const soon = new Date(now.getTime() + WARN_DAYS * DAY).toISOString();
  const { data } = await db.from('subscriptions').select('*').in('status', ['trial', 'active']);
  for (const sub of (data ?? []) as Subscription[]) {
    if (sub.status === 'trial' && sub.trial_ends_at) {
      const r = await settleTrial(db, sub, now);
      if (r.ended) {
        out.pastDue.push(sub.id);
        if (r.invoiceId) out.invoiced.push(r.invoiceId);
      } else if (sub.trial_ends_at > nowIso && sub.trial_ends_at <= soon && !sub.trial_warned_at) {
        await db.from('subscriptions').update({ trial_warned_at: nowIso }).eq('id', sub.id).is('trial_warned_at', null);
        await notify(db, sub.merchant_id, { type: 'system', title: `Your free pilot ends on ${day(sub.trial_ends_at)}`, body: `It ends sooner if the shop sends ${PLANS.pilot.trialMessages.toLocaleString('en-PK')} messages before that day. After that the bot hands new chats to you until the ${PLANS[paidPlan(sub.plan)].label} plan (${rs(planPricePaisa(paidPlan(sub.plan)))} a month) is paid. Nothing is deleted.`, data: { action: 'trial_ending' } });
        out.warned.push(sub.id);
      }
      continue;
    }
    if (sub.status === 'active' && sub.current_period_end) {
      if (sub.current_period_end <= soon) {
        const inv = await createInvoice(db, sub, sub.current_period_end);
        if (inv) out.invoiced.push(inv);
      }
      const graceEnd = new Date(new Date(sub.current_period_end).getTime() + GRACE_DAYS * DAY).toISOString();
      if (graceEnd <= nowIso) {
        // Only the plan's own invoice: extra website messages nobody paid for must not stop the shop.
        const due = await db.from('invoices').select('id').eq('subscription_id', sub.id).eq('status', 'due').is('website_messages', null).limit(1).maybeSingle();
        if (due.data) {
          await db.from('subscriptions').update({ status: 'past_due', updated_at: nowIso }).eq('id', sub.id).eq('status', 'active');
          await notify(db, sub.merchant_id, { type: 'system', title: 'Invoice overdue: the bot is in hand-over mode', body: 'The last invoice is 7 days overdue, so the bot hands every new chat to you. Messages are still stored. Pay and enter the reference in Billing to restore selling.', data: { action: 'past_due', invoiceId: due.data.id } });
          out.pastDue.push(sub.id);
        }
      }
    }
  }
  if (out.warned.length || out.pastDue.length || out.invoiced.length) logger.info(out, 'billing job');
  return out;
}

/** FR-P7.5: the console marks a transfer received: the invoice is paid and the period runs to the invoice's end. */
export async function markInvoicePaid(db: SupabaseClient, invoiceId: string, adminAuthUserId: string | null, now: Date = new Date()): Promise<{ ok: true } | { ok: false; status: 404 | 409; message: string }> {
  const kind = await db.from('invoices').select('website_messages').eq('id', invoiceId).maybeSingle();
  // Unread is not "a plan's invoice": a message pack taken for one would overwrite the shop's paid period.
  if (kind.error) throw new Error(`invoice not read: ${kind.error.message}`);
  if (kind.data?.website_messages) return payWebsiteMessages(db, invoiceId, adminAuthUserId);
  const { data: paid } = await db.from('invoices').update({ status: 'paid', paid_at: now.toISOString(), marked_by_platform_admin: adminAuthUserId })
    .match({ id: invoiceId, status: 'due' }).is('website_messages', null).select('id, merchant_id, subscription_id, plan, period_start, period_end, amount_paisa').maybeSingle();
  if (!paid) {
    const any = await db.from('invoices').select('id').eq('id', invoiceId).maybeSingle();
    return any.data ? { ok: false, status: 409, message: 'invoice is not due' } : { ok: false, status: 404, message: 'invoice not found' };
  }
  await db.from('subscriptions').update({ status: 'active', plan: paid.plan, current_period_start: paid.period_start, current_period_end: paid.period_end, updated_at: now.toISOString() }).eq('id', paid.subscription_id);
  await db.from('merchants').update({ plan: paid.plan }).eq('id', paid.merchant_id);
  await db.from('audit_log').insert({ merchant_id: paid.merchant_id, actor: 'platform', user_id: adminAuthUserId, action: 'invoice_paid', entity: 'invoice', entity_id: paid.id, diff: { amount_paisa: paid.amount_paisa, period_end: paid.period_end } });
  await notify(db, paid.merchant_id, { type: 'system', title: 'Payment received, thank you', body: `Your ${PLANS[paid.plan as Plan].label} plan runs until ${day(paid.period_end)}. The bot is selling again.`, data: { action: 'invoice_paid', invoiceId: paid.id } });
  return { ok: true };
}

/** Extra website messages: they are added to what the shop has left, and its plan and period stay as they are. */
async function payWebsiteMessages(db: SupabaseClient, invoiceId: string, by: string | null): Promise<{ ok: true } | { ok: false; status: 409; message: string }> {
  const { data, error } = await db.rpc('pay_website_messages', { p_invoice: invoiceId, p_by: by });
  if (error) throw new Error(`website messages not added: ${error.message}`);
  const paid = (data as { shop: string; messages: number; amount: number; extra: number }[])[0];
  if (!paid) return { ok: false, status: 409, message: 'invoice is not due' };
  const count = (x: number) => x.toLocaleString('en-PK');
  await db.from('audit_log').insert({ merchant_id: paid.shop, actor: 'platform', user_id: by, action: 'invoice_paid', entity: 'invoice', entity_id: invoiceId, diff: { amount_paisa: paid.amount, website_messages: paid.messages } });
  await notify(db, paid.shop, { type: 'system', title: 'Payment received, thank you', body: `${count(paid.messages)} website messages added. You have ${count(paid.extra)} extra messages; they stay until used.`, data: { action: 'invoice_paid', invoiceId } });
  return { ok: true };
}

export function startBillingJob(): void {
  // F1: each run writes a job_runs heartbeat for the platform console's Jobs tab.
  const run = () => {
    const db = getServiceClient();
    void runJob(db, 'billing', 21600, async () => {
      const r = await runBillingJob(db);
      return { warned: r.warned.length, pastDue: r.pastDue.length, invoiced: r.invoiced.length };
    });
  };
  run();
  setInterval(run, 6 * 60 * 60_000).unref(); // four times a day is plenty for 7-day windows
}
