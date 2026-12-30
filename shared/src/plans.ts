// Plan definitions (SRS P7, FR-P7.1). Limits live here; prices are backend config
// (PLAN_BASIC_PRICE_PAISA, PLAN_PRO_PRICE_PAISA) so the pilot can change them without a deploy.
// A "conversation" is a chat with at least one inbound message in the period month.
//
// The free trial is the pilot plan: it ends after `trialDays` or once the shop has sent
// `trialMessages` WhatsApp messages, whichever comes first (the owner's decision, 2026-12-29; it was
// 30 days and no message limit before). The pricing page says the same thing in words: change both.
// The pilot's conversation limit equals its message limit so that it can never end a trial first.
import type { Plan } from './enums';

export const PLANS: Record<Plan, { label: string; conversations: number; trialDays: number; trialMessages: number }> = {
  pilot: { label: 'Pilot', conversations: 1000, trialDays: 15, trialMessages: 1000 },
  basic: { label: 'Basic', conversations: 1000, trialDays: 0, trialMessages: 0 },
  pro: { label: 'Pro', conversations: 5000, trialDays: 0, trialMessages: 0 },
};

/**
 * Website messages a shop gets each month, counted apart from WhatsApp (the owner's decision, 2026-12-30;
 * it was 3,000 chats for a day). One message is one a visitor wrote and the bot answered, because each of
 * those is what the AI costs. The month's messages end with the month; bought ones stay until used.
 */
export const WEBSITE_MESSAGES_PER_MONTH = 3000;
/** Extra messages are sold in packs of this many; the price is WEBSITE_PACK_PRICE_PAISA in the backend's config. */
export const WEBSITE_PACK_MESSAGES = 1000;
/** Websites one shop may run the bot on (the owner's decision, 2026-12-30). They share its catalogue and its chats. */
export const WEBSITES_PER_SHOP = 3;

export const SubscriptionStatus = ['trial', 'active', 'past_due', 'expired'] as const;
export type SubscriptionStatus = (typeof SubscriptionStatus)[number];

export const InvoiceStatus = ['due', 'paid', 'void'] as const;
export type InvoiceStatus = (typeof InvoiceStatus)[number];
