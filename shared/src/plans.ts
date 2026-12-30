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
 * Website chats a shop gets each month, counted apart from the WhatsApp conversations above (the
 * owner's decision, 2026-12-29). A chat is one visitor who wrote at least one message that month.
 */
export const WEBSITE_CHATS_PER_MONTH = 3000;
/** Websites one shop may run the bot on (the owner's decision, 2026-12-30). They share its catalogue and its chats. */
export const WEBSITES_PER_SHOP = 3;

export const SubscriptionStatus = ['trial', 'active', 'past_due', 'expired'] as const;
export type SubscriptionStatus = (typeof SubscriptionStatus)[number];

export const InvoiceStatus = ['due', 'paid', 'void'] as const;
export type InvoiceStatus = (typeof InvoiceStatus)[number];
