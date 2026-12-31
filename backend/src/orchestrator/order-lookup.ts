import type { SupabaseClient } from '@supabase/supabase-js';
import { isPakistaniMobile, phoneDigits, samePhone } from '../lib/phone';
import { countOf, tooMany } from '../lib/too-many';

/**
 * A website visitor asks about an order that is not of this chat: placed on WhatsApp, or on another phone. They
 * have to give its number AND the mobile number on it. Order numbers count up, so one alone would open everybody's.
 */
export type Why = 'status' | 'cancel' | 'change';
/** What the chat remembers between the question and the two numbers. */
export interface Lookup { why: Why; /** Their first message, for the owner. */ said: string; number?: string | null; phone?: string | null; at: string }
export interface FoundOrder { id: string; order_number: string; status: string; payment_status: string | null; eta_text: string | null }

const PHONE_RE = /(?<!\d)(?:(?:\+|00)?92[\s-]?|0)?3\d{2}[\s-]?\d{3}[\s-]?\d{4}(?!\d)/;
const NAMED_RE = /\b(?:sc|sk)[\s-]*(\d{1,9})\b/i;
const BARE_RE = /(?<!\d)#?(\d{3,6})(?!\d)/;
const FILLERS = /\b(hai|he|h|ye|yeh|ji|jee|aur|ok)\b/gi;
const PRICE_WORDS = /\b(rs|rupees?|rupay|price|kitn\w*|discount|mein\s+(de|do|den|dein|dena))\b/i;

/**
 * The order number (digits only) and the mobile number in a message. A number without its "SC-" counts only when
 * this must be about an order we do not know (`asked`), and it stands alone or the message says "order" or "number": "polo 2500 ka hai?" does not.
 */
export function orderDetails(text: string, asked: boolean): { number: string | null; phone: string | null } {
  const hit = PHONE_RE.exec(text)?.[0] ?? null;
  const digits = phoneDigits(hit?.trim().startsWith('3') ? `0${hit.trim()}` : hit);
  const phone = isPakistaniMobile(digits) ? digits : null;
  const rest = phone ? text.replace(hit!, ' ') : text;
  const meant = /\b(order|number|no)\b/i.test(rest) ? !PRICE_WORDS.test(rest) : !/\p{L}/u.test(rest.replace(FILLERS, ''));
  const bare = asked && meant ? BARE_RE.exec(rest)?.[1] : null;
  return { number: NAMED_RE.exec(rest)?.[1] ?? bare ?? null, phone };
}

/** Is this the order with that number? "1042" is SC-1042, and SK-1042 for one from before December 2026. */
export const isNumber = (orderNumber: string | null | undefined, digits: string): boolean => orderNumber?.replace(/\D/g, '') === digits;

const DAY = 24 * 60 * 60_000;
const TRIES_PER_CHAT = 3;
const TRIES_PER_PHONE = 10; // over all chats: a new browser is a new chat
const phoneKey = (merchantId: string, phone: string) => `lookup:${merchantId}:${phone}`;

/** The order, 'none' when the two do not belong together (which of them is wrong is never said), or 'stop' after too many tries. */
export async function findOrder(db: SupabaseClient, at: { merchantId: string; conversationId: string }, number: string, phone: string): Promise<FoundOrder | 'none' | 'stop'> {
  const key = phoneKey(at.merchantId, phone);
  if (countOf(key) >= TRIES_PER_PHONE) return 'stop';
  const { data, error } = await db.from('orders').select('id, order_number, status, payment_status, eta_text, delivery_phone, customers(wa_id)')
    .eq('merchant_id', at.merchantId).in('order_number', [`SC-${number}`, `SK-${number}`]).limit(1).maybeSingle();
  if (error) throw new Error(`order lookup failed: ${error.message}`);
  const o = data as (FoundOrder & { delivery_phone: string | null; customers: { wa_id: string } | { wa_id: string }[] | null }) | null;
  const buyer = Array.isArray(o?.customers) ? o?.customers[0] : o?.customers;
  if (o && (samePhone(o.delivery_phone, phone) || samePhone(buyer?.wa_id, phone))) return { id: o.id, order_number: o.order_number, status: o.status, payment_status: o.payment_status, eta_text: o.eta_text };
  tooMany(key, TRIES_PER_PHONE, DAY);
  return tooMany(`lookup:${at.conversationId}`, TRIES_PER_CHAT - 1, DAY) ? 'stop' : 'none';
}

const FOR: Record<Why, string> = { status: 'Order ka status batane ke liye', cancel: 'Order cancel karwane ke liye', change: 'Order mein change ke liye' };
/** What is still missing. There is always a way to the owner for somebody without the number. */
export function askLine(l: Pick<Lookup, 'why' | 'number' | 'phone'>): string {
  if (l.number) return 'Shukriya. Ab woh mobile number bhi bhej dein jo is order mein diya tha.';
  const lost = 'Order number yaad na ho to "malik" likh dein.';
  if (l.phone) return `Shukriya. Ab order number bhi bhej dein (jaise SC-1042). ${lost}`;
  return `${FOR[l.why]} order number (jaise SC-1042) aur order wala mobile number bhej dein. ${lost}`;
}
/** They do not have the number, or want the owner: never keep asking. */
export const NO_NUMBER_RE = /\b(malik|owner|yaad nahi|yad nahi|pata nahi|nahi pata|maloom nahi|bhool\s*ga\w+)\b/i;
