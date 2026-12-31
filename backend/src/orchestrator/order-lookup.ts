import type { SupabaseClient } from '@supabase/supabase-js';
import { isPakistaniMobile, phoneDigits, samePhone } from '../lib/phone';
import { tooMany } from '../lib/too-many';

/**
 * A website visitor asks about an order that is not of this chat: placed on WhatsApp, or on another phone. They
 * have to give its number AND the mobile number on it. Order numbers count up, so one alone would open everybody's.
 */
export type Why = 'status' | 'cancel' | 'change';
/** What the chat remembers between the question and the two numbers. */
export interface Lookup { why: Why; /** Their first message, for the owner. */ said: string; number?: string | null; phone?: string | null; at: string }
export interface FoundOrder { id: string; order_number: string; status: string; payment_status: string | null; eta_text: string | null }

const PHONE_RE = /(?<!\d)(?:(?:\+|00)?92[\s.-]?|0)?3(?:[\s.-]?\d){9}(?!\d)/;
/** A mobile number with a digit missing or too many: not one, but not an order number either. */
const PHONE_LIKE_RE = /(?<!\d)(?:\+?92|0)(?:[\s.-]?\d){5,}/g;
const NAMED_RE = /\b(?:sc|sk)[\s-]*(\d{1,9})\b|\border\s*(?:number|no\.?|num|#)\s*:?\s*(\d{3,9})\b|#(\d{3,9})\b/i;
const BARE_RE = /(?<!\d)([1-9]\d{2,5})(?!\d)/;
/** What people write around an order number. Any other word, and a number without its "SC-" may be a price or a quantity. */
const AROUND = /\b(hai|he|h|ye|yeh|ji|jee|aur|ok|sorry|order|number|no|num|mera|meri|mere|wala|ka|ki|ke|status|kahan|kidhar|kab|tak|aayega|main|mein|ne|kal|kiya|tha|mobile|phone)\b/gi;

/**
 * The order number (digits only) and the mobile number in a message. `named`: it was written as an order number
 * ("SC-1042", "order number 1042", "#1042"). A number on its own counts only when this must be about an order we do not
 * know (`asked`) and nothing else is said: "polo 2500 ka hai?" and "150 polo ka order dena hai" name no order.
 */
export function orderDetails(text: string, asked: boolean): { number: string | null; named: boolean; phone: string | null } {
  const hit = PHONE_RE.exec(text)?.[0] ?? null;
  const digits = phoneDigits(hit?.startsWith('3') ? `0${hit}` : hit);
  const phone = isPakistaniMobile(digits) ? digits : null;
  const rest = (phone ? text.replace(hit!, ' ') : text).replace(PHONE_LIKE_RE, ' ');
  const named = NAMED_RE.exec(rest);
  if (named) return { number: named[1] ?? named[2] ?? named[3] ?? null, named: true, phone };
  const bare = asked && !/\p{L}/u.test(rest.replace(AROUND, '')) ? BARE_RE.exec(rest)?.[1] ?? null : null;
  return { number: bare, named: false, phone };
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
  if (tooMany(key, TRIES_PER_PHONE, DAY)) return 'stop'; // counted before looking, so that a burst of chats cannot get past it
  const { data, error } = await db.from('orders').select('id, order_number, status, payment_status, eta_text, delivery_phone, customers(wa_id)')
    .eq('merchant_id', at.merchantId).in('order_number', [`SC-${number}`, `SK-${number}`]).limit(1).maybeSingle();
  if (error) throw new Error(`order lookup failed: ${error.message}`);
  const o = data as (FoundOrder & { delivery_phone: string | null; customers: { wa_id: string } | { wa_id: string }[] | null }) | null;
  const buyer = Array.isArray(o?.customers) ? o?.customers[0] : o?.customers;
  if (o && (samePhone(o.delivery_phone, phone) || samePhone(buyer?.wa_id, phone))) return { id: o.id, order_number: o.order_number, status: o.status, payment_status: o.payment_status, eta_text: o.eta_text };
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
